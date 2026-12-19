import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { database, addUser, now } from '../server/core.js'
import { createApp } from '../server/app.js'
import { parseConfig, readRouters } from '../server/zabbix.js'
import { randomUUID } from 'node:crypto'

async function setup(t, opts = {}) {
  const db = database(),
    password = randomUUID()
  for (const role of ['Admin', 'Teknisi', 'Sales', 'Finance'])
    await addUser(db, {
      name: role,
      email: role + '@demo.test',
      password,
      role,
    })
  const server = createApp(db, { secure: false, ...opts }).listen(
    0,
    '127.0.0.1',
  )
  await once(server, 'listening')
  t.after(() => {
    server.close()
    db.close()
  })
  const call = async (path, body, cookie = '', headers = {}) =>
    fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        cookie,
        'X-Preventix': '1',
        'content-type': 'application/json',
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    })
  const login = async (role) => {
    const r = await call('login', { email: role + '@demo.test', password })
    assert.equal(r.status, 200)
    const cookie = r.headers.get('set-cookie')
    assert.match(cookie, /HttpOnly/)
    assert.match(cookie, /SameSite=Strict/)
    return cookie.split(';')[0]
  }
  return { call, login, db }
}
const client = {
  name: 'Pelanggan',
  phone: '08000000011',
  area: 'Utara',
  plan: 'Home',
  price: 100000,
  dueDay: 10,
  state: 'Aktif',
}
test('API enforces role boundaries, ownership, session invalidation and excludes demo routes', async (t) => {
  const { call, login } = await setup(t)
  assert.equal((await call('state')).status, 401)
  const admin = await login('Admin'),
    sales = await login('Sales'),
    tech = await login('Teknisi'),
    fin = await login('Finance')
  assert.equal(
    (await call('cycle', {}, admin, { 'X-Preventix': '' })).status,
    403,
  )
  const { invoice } = await (await call('customers', client, admin)).json()
  assert.ok(invoice)
  assert.equal(
    (await call('customers', { ...client, commission: 999 }, sales)).status,
    200,
  )
  assert.equal((await call('customers', client, tech)).status, 403)
  assert.equal((await call('payments', {}, tech)).status, 403)
  assert.equal((await call('cash', {}, sales)).status, 403)
  assert.equal((await call('tickets', {}, fin)).status, 403)
  assert.equal((await call('users', {}, fin)).status, 403)
  assert.equal((await call('simulate/' + invoice, {}, admin)).status, 404)
  assert.equal((await call('checkout/' + invoice, {}, admin)).status, 404)
  const info = await (await call('state', null, sales)).json()
  assert.equal(info.customers.length, 1)
  assert.equal(info.customers[0].state, 'Pemasangan')
  assert.equal(
    info.invoices.length +
      info.ledger.length +
      info.tickets.length +
      info.notices.length,
    0,
  )
  const network = await (await call('state', null, tech)).json()
  assert.equal(
    network.ledger.length + network.invoices.length + network.sales.length,
    0,
  )
  assert.equal(network.tickets.length, 1)
  assert.ok(!network.users.some((u) => u.hash))
  assert.equal((await call('users/1/toggle', {}, admin)).status, 403)
  assert.equal((await call('users/3/toggle', {}, admin)).status, 200)
  assert.equal((await call('state', null, sales)).status, 401)
  await call('logout', {}, admin)
  assert.equal((await call('state', null, admin)).status, 401)
})
test('monitor ingestion requires a separate token and validation rejects invalid input', async (t) => {
  const monitorToken = randomUUID(),
    { call, login } = await setup(t, { monitorToken })
  const admin = await login('Admin')
  const { id } = await (await call('customers', client, admin)).json()
  const data = { customer: id, sampled: now(), ppp: 'Online', optic: 'Unknown' }
  const headers = { authorization: 'Bearer ' + monitorToken }
  assert.equal((await call('monitor', data, admin)).status, 401)
  assert.equal((await call('monitor', data, '', headers)).status, 200)
  assert.equal(
    (await call('monitor', { ...data, rx: 999 }, '', headers)).status,
    422,
  )
  assert.equal((await call('state', null, '', headers)).status, 401)
})
test('Zabbix adapter limits requests to configured items, discards unsupported samples and sends no writes', async () => {
  assert.equal(parseConfig({}), null)
  assert.throws(() =>
    parseConfig({ ZABBIX_URL: 'http://example.test/api_jsonrpc.php' }),
  )
  const config = parseConfig({
    ZABBIX_URL: 'https://example.test/api_jsonrpc.php',
    ZABBIX_TOKEN: randomUUID(),
    ZABBIX_ROUTERS: JSON.stringify([
      { name: 'A', site: 'POP', uptime: '1', rx: '2', tx: '3' },
    ]),
  })
  const result = [1, 2, 3].map((id) => ({
    itemid: String(id),
    lastclock: 1700000000 + id,
    lastvalue: String(id * 1000),
    status: '0',
    state: '0',
  }))
  const send = async (url, opts) => {
    const body = JSON.parse(opts.body)
    assert.equal(body.method, 'item.get')
    assert.deepEqual(body.params.itemids, ['1', '2', '3'])
    assert.equal(opts.redirect, 'error')
    return { ok: true, json: async () => ({ result }) }
  }
  const [r] = await readRouters(config, send)
  assert.equal(r.uptime, 1000)
  assert.equal(r.rx, 2000)
  assert.equal(r.sampled, new Date(1700000001000).toISOString())
  result[2].state = '1'
  assert.equal((await readRouters(config, send))[0].sampled, null)
})
