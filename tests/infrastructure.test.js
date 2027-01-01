import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { database } from '../server/core.js'
import {
  parseConfig,
  readRouters,
  inspectMapping,
  routerCache,
} from '../server/zabbix.js'
import { infrastructure } from '../server/infrastructure.js'
const env = {
  ZABBIX_URL: 'https://test.invalid/api_jsonrpc.php',
  ZABBIX_TOKEN: 't'.repeat(22),
}
const parse = (rows) =>
  parseConfig({ ...env, ZABBIX_ROUTERS: JSON.stringify(rows) })
const clock = Math.floor(Date.now() / 1000)
function device(id, kind = 'OLT', site = 'North') {
  const n = String(id)
  const d = {
    site,
    kind,
    vendor: 'Sample',
    model: 'A',
    name: kind + n,
    hostid: n,
    uptime: n + '01',
    rx: n + '02',
    tx: n + '03',
    availability: n + '04',
  }
  if (kind === 'OLT')
    d.ports = [
      {
        name: 'PON 1/1',
        status: n + '05',
        capacity: 64,
        onus: [
          {
            serial: 'ONU-' + n,
            customer: 'ARY-' + n,
            status: n + '06',
            optical: n + '07',
          },
          { serial: 'Spare-' + n, status: n + '08' },
        ],
      },
    ]
  return d
}
const owner = { role: 'Owner' }
const item = (id) => ({
  itemid: id,
  hostid: id.slice(0, -2),
  value_type: '0',
  units:
    { '01': 's', '02': 'bps', '03': 'bps', '07': 'dBm' }[id.slice(-2)] || '',
  lastvalue: { '06': '2', '07': '-19.5', '08': '0' }[id.slice(-2)] || '1',
  lastclock: clock,
  status: '0',
  state: '0',
})
const answer =
  (fn) =>
  async (url, { body }) => {
    const call = JSON.parse(body)
    assert.equal(call.method, 'item.get')
    return {
      ok: true,
      json: async () => ({ result: fn(call.params.itemids.map(item)) }),
    }
  }
test('One host, many sites and read-only inventory file share the same parser', (t) => {
  const server = device(1, 'Server'),
    vm = { ...device(2, 'VM'), parent: 'Server1' }
  const fleet = [
    vm,
    server,
    device(3),
    device(4, 'OLT', 'South'),
    device(5, 'Switch'),
  ]
  assert.equal(routerCache(false, parse([server])).rows()[0].sampled, null)
  const dir = mkdtempSync(join(tmpdir(), 'inventory-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'test.json')
  writeFileSync(file, JSON.stringify(fleet))
  assert.deepEqual(
    parseConfig({ ...env, ZABBIX_INVENTORY_FILE: file }),
    parse(fleet),
  )
  assert.throws(() =>
    parseConfig({ ...env, ZABBIX_INVENTORY_FILE: file, ZABBIX_ROUTERS: '[]' }),
  )
  for (const bad of [
    { ...vm, site: 'South' },
    { ...vm, parent: 'VM2' },
    { ...vm, hostid: '1' },
    { ...vm, rx: '101' },
    { ...vm, ports: [] },
    { ...vm, hostid: undefined },
  ]) {
    assert.throws(() => parse([server, bad]))
  }
  for (const change of [
    (p) => (p.capacity = 1),
    (p) => (p.onus[0].status = '101'),
    (p) => (p.onus[0].serial = 'spare-1'),
    (p) => (p.onus[1].customer = 'ARY-1'),
    (p) => (p.onus[0].status = '105'),
  ]) {
    const a = device(1)
    change(a.ports[0])
    assert.throws(() => parse([a]))
  }
  const a = device(1)
  a.ports.push(a.ports[0])
  assert.throws(() => parse([a]))
})
test('Distinct OLTs can reuse a PON label. LOS is distinct from offline and stale readings become unknown', async (t) => {
  const db = database()
  t.after(() => db.close())
  const config = parse([device(1), device(2, 'OLT', 'South')])
  const rows = await readRouters(
    config,
    answer((x) => x),
  )
  const view = (q, u = owner, at = clock * 1000) =>
    infrastructure(db, u, q, () => rows, false, at)
  const north = { role: 'NOCC', site: 'North', area: 'One' }
  assert.equal(view({}, north).devices.length, 1)
  assert.equal(view({}, north).devices[0].counts.total, 1)
  assert.deepEqual(view({}).onus, [])
  assert.deepEqual(view({}).ports, [])
  assert.equal(view({}).devices[0].status, 'Up')
  for (const id of [1, 2]) {
    const q = { device: 'OLT' + id, port: 'PON 1/1' }
    const v = view(q)
    assert.deepEqual(
      v.onus.map((o) => o.status),
      ['LOS', 'Offline'],
    )
    assert.equal(v.onus[0].serial, 'ONU-' + id)
    assert.equal(v.onus[0].optical, -19.5)
    assert.equal(v.ports[0].los, 1)
    assert.equal(v.ports[0].offline, 1)
    assert.equal(v.ports[0].status, 'Up')
    assert.doesNotMatch(JSON.stringify(v), /hostid|itemid|availability|token/)
    const stale = view(q, owner, (clock + 301) * 1000)
    assert.equal(stale.devices[0].status, 'Unknown')
    assert.equal(stale.ports[0].unknown, 2)
    assert.equal(stale.onus[0].optical, null)
  }
  assert.throws(() => view({ device: 'OLT2' }, north), /unavailable/)
  assert.throws(() => view({ port: 'PON 1/1' }), /unavailable/)
  for (const role of ['Customer', 'Admin', 'Sales', 'Finance'])
    assert.throws(() => view({}, { role }), /Access denied/)
})
test('Wrong host, stale sample, invalid optics or unnormalized status cannot create a live signal', async () => {
  const cfg = parse([device(1), device(2)])
  const send = answer((items) =>
    items.map((i) => {
      if (['101', '104', '105'].includes(i.itemid)) i.hostid = '2'
      if (i.itemid === '106') i.lastvalue = '9'
      if (i.itemid === '107') i.units = 'W'
      if (i.itemid === '108') i.lastclock = clock - 301
      return i
    }),
  )
  const [a, b] = await readRouters(cfg, send)
  assert.equal(a.sampled, null)
  assert.equal(a.availability, null)
  assert.equal(a.ports[0].status, null)
  assert.equal(a.ports[0].onus[0].optical, null)
  assert.ok(a.ports[0].onus.every((o) => o.status === null))
  assert.ok(b.sampled)
  const reports = await inspectMapping(cfg, send)
  assert.ok(reports[0].problems.length)
  assert.deepEqual(reports[1].problems, [])
})
test('Larger inventories split item.get into bounded batches', async () => {
  const cfg = parse(Array.from({ length: 80 }, (_, i) => device(i + 1)))
  const requests = []
  const rows = await readRouters(
    cfg,
    answer((items) => {
      requests.push(items.length)
      return items
    }),
  )
  assert.deepEqual(requests, [500, 140])
  assert.equal(rows[79].ports[0].onus[0].status.value, 2)
})

test('The documented inventory works as a single server or a multi-site deployment', () => {
  const { routers } = parseConfig({
    ...env,
    ZABBIX_INVENTORY_FILE: 'deploy/zabbix/inventory.example.json',
  })
  assert.equal(routers.length, 4)
  assert.equal(parse([routers[0]]).routers[0].kind, 'Server')
})
