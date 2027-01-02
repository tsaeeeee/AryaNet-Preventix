import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reading, vmSeries } from '../server/lab-metrics.js'
import { readFileSync } from 'node:fs'
import { pages } from '../src/views.js'

test('Monitoring replaces separate network navigation and retains scoped roles', () => {
  const p = pages.filter((x) => x[0] === 'Monitor')
  assert.equal(p.length, 1)
  assert.deepEqual(p[0][3], ['NOCC', 'Teknisi', 'Owner'])
  assert.equal(
    pages.some((x) => x[0] === 'Router'),
    false,
  )
})

test('Host samples use Linux available memory, CPU deltas and bits per second, preserving gaps and resets', () => {
  const now = 1800000000000
  const mock = {
    stat: 'cpu 10 0 10 100 10 0 0 0 4 0\ncpu0 0\ncpu1 0',
    uptime: '72000.10 20',
    loadavg: '1.05 1.24 1.12 2/100 334',
    meminfo:
      'MemTotal:  4000 kB\nMemAvailable:  1300 kB\nSwapTotal: 1024 kB\nSwapFree: 1024 kB',
    rx: '1000000',
    tx: '50000',
    pulse: '1799999990',
  }
  const read = (k) => mock[k]
  const disk = { bsize: 4096, blocks: 600000, bfree: 120000 }
  const a = reading(read, disk, now)
  assert.equal(a.point.cpu, null)
  assert.equal(a.point.cores, 2)
  assert.equal(a.point.ram, 2700 * 1024)
  assert.equal(a.point.swap, 0)
  assert.equal(a.point.disk, 480000 * 4096)
  assert.equal(a.point.load15, 1.12)
  assert.equal(a.point.rx, null)
  assert.equal(a.point.pulse, now - 10000)
  mock.stat = 'cpu 20 0 20 180 10 0 0 0 10 0\ncpu0 0\ncpu1 0'
  mock.rx = '2875000'
  mock.tx = '2'
  mock.pulse = '1899999999'
  const b = reading(read, disk, now + 15000, a.raw)
  assert.equal(b.point.cpu, 20)
  assert.equal(b.point.rx, 1000000)
  assert.equal(b.point.tx, null)
  assert.equal(b.point.pulse, null)
  assert.equal(reading(read, disk, now + 120000, a.raw).point.rx, null)
  const empty = reading(() => '', disk, now)
  assert.equal(empty.point.load1, null)
  assert.equal(empty.point.ram, null)
  assert.equal(empty.point.pulse, null)
})

test('Lab history is bounded, opt-in and checked against current site assignments', () => {
  const at = 1800000000000
  const rows = Array.from({ length: 6000 }, (_, n) => ({
    at: at - n * 15000,
  })).reverse()
  const lab = { rows: () => rows }
  let open = true
  const db = { all: () => (open ? [{ site: 'North POP' }] : []) }
  const result = (role, site = 'North POP', minutes = '15') =>
    vmSeries(db, { role, site }, minutes, lab, at)
  for (const r of ['Admin', 'Customer', 'Finance', 'Sales', 'Partner'])
    assert.throws(() => result(r), /Access denied/)
  assert.equal(result('NOCC', 'South POP').enabled, false)
  assert.equal(result('NOCC').rows.length, 61)
  assert.equal(result('Teknisi').enabled, true)
  open = false
  assert.equal(result('Teknisi').rows.length, 0)
  assert.equal(vmSeries(db, { role: 'Owner' }, '15', null).enabled, false)
  const summary = result('Owner', null, '1440')
  assert.ok(summary.rows.length <= 361)
  assert.equal(summary.rows.at(-1).at, at)
  assert.throws(() => result('Owner', null, '-1'), /Invalid time/)
})

test('Opt-in monitoring mounts only individual counters read-only, without a Docker socket', () => {
  const spec = readFileSync('compose.dev2117.metrics.yaml', 'utf8')
  assert.equal((spec.match(/read_only: true/g) || []).length, 7)
  assert.doesNotMatch(
    spec,
    /docker\.sock|privileged|network_mode|ports:|pid:|\/proc\/net/,
  )
  const paths = Array.from(
    spec.matchAll(/target: \/run\/metrics\/(\w+)/g),
    (m) => m[1],
  )
  assert.deepEqual(paths, [
    'stat',
    'loadavg',
    'meminfo',
    'uptime',
    'rx',
    'tx',
    'pulse',
  ])
  const pulse = readFileSync('deploy/zabbix/pulse.yaml', 'utf8')
  assert.match(pulse, /grep -qx 1 && date \+%s/)
  assert.doesNotMatch(pulse, /ports:|privileged|docker\.sock/)
})

test('Zabbix optional core metrics use scoped item IDs, clocks and units independently, with 24-hour retention', async (t) => {
  const { database } = await import('../server/core.js')
  const { parseConfig, readRouters } = await import('../server/zabbix.js')
  const { recordRouters, samples, prune } =
    await import('../server/telemetry.js')
  const db = database()
  t.after(() => db.close())
  const cfg = {
    name: 'R1',
    site: 'North',
    uptime: '1',
    rx: '2',
    tx: '3',
    cpu: '4',
    ram: '5',
    load1: '6',
    swap: '7',
    disk: '8',
  }
  const parse = (r) =>
    parseConfig({
      ZABBIX_TOKEN: 't'.repeat(20),
      ZABBIX_ROUTERS: JSON.stringify([r]),
      ZABBIX_URL: 'https://test.invalid/api_jsonrpc.php',
    })
  assert.throws(() => parse({ ...cfg, cpu: '3' }), /different item/)
  const time = Math.floor(Date.now() / 1000)
  const items = ['s', 'bps', 'bps', '%', 'B', '', '%', '%'].map((units, i) => ({
    hostid: i === 6 ? 'other' : 'one',
    itemid: String(i + 1),
    value_type: 0,
    lastvalue: i === 7 ? '101' : '43',
    lastclock: time - i,
    status: 0,
    state: 0,
    units,
  }))
  const routers = await readRouters(parse(cfg), async (_, options) => {
    const msg = JSON.parse(options.body)
    assert.equal(msg.method, 'item.get')
    assert.deepEqual(msg.params.itemids.sort(), [
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
    ])
    assert.ok(msg.params.output.includes('units'))
    return { ok: true, json: async () => ({ result: items }) }
  })
  assert.equal(routers[0].cpu, 43)
  for (const k of ['ram', 'disk', 'swap'])
    assert.equal(routers[0][k], undefined)
  recordRouters(db, routers)
  recordRouters(db, routers)
  const get = (site, demo = false) =>
    samples(
      db,
      { role: 'NOCC', site },
      { target: 'R1', source: 'zabbix', minutes: '60' },
      () => routers,
      demo,
    ).rows
  assert.deepEqual(
    get('North').map((r) => r.kind),
    ['load1', 'cpu', 'tx', 'rx', 'uptime'],
  )
  assert.equal(get('North')[1].at, (time - 3) * 1000)
  assert.deepEqual(get('North', true), [])
  assert.throws(() => get('Other'), /assignment/)
  prune(db, Date.now() + 86401000)
  assert.deepEqual(get('North'), [])
})
