import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { database, addUser, now, localDate } from '../server/core.js'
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
  const create = (role, handle, extra = {}) =>
    addUser(db, {
      name: role,
      email: handle + '@demo.test',
      role,
      password,
      ...extra,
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
  return { call, login, db, create, password }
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
  const { call, login, create } = await setup(t)
  assert.equal((await call('state')).status, 401)
  const admin = await login('Admin'),
    sales = await login('Sales'),
    tech = await login('Teknisi'),
    fin = await login('Finance')
  assert.equal(
    (await call('cycle', {}, admin, { 'X-Preventix': '' })).status,
    403,
  )
  await create('NOCC', 'noc', { area: 'Utara' })
  const noc = await login('noc')
  const { id: planId } = await (
    await call('plans', { name: 'Basic', price: 120000 }, admin)
  ).json()
  const { invoice } = await (await call('customers', client, fin)).json()
  assert.ok(invoice)
  assert.equal(
    (await call('customers', { ...client, planId, commission: 999 }, sales))
      .status,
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
  assert.equal(info.customers.length, 0)
  assert.equal(info.applications[0].decision, 'Pending')
  assert.equal((await read(call, noc)).tickets.length, 0)
  const path = 'review/' + info.applications[0].id
  const approval = {
    decision: 'Approved',
    reason: 'Port available',
    appointment: localDate(),
  }
  assert.equal((await call(path, approval, sales)).status, 403)
  await post(call, admin, path, approval)
  assert.equal((await call(path, approval, admin)).status, 409)
  assert.equal((await read(call, sales)).customers[0].state, 'Pemasangan')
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
  assert.equal(network.tickets.length, 0)
  assert.deepEqual(network.customers, [])
  assert.equal(
    (await (await call('state', null, noc)).json()).tickets.length,
    1,
  )
  assert.equal((await call('payments', {}, admin)).status, 403)
  assert.equal((await call('customers', client, admin)).status, 403)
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
  const { id } = await (
    await call('customers', client, await login('Finance'))
  ).json()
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
async function read(call, cookie) {
  const response = await call('state', null, cookie)
  assert.equal(response.status, 200)
  return response.json()
}
async function post(call, cookie, path, payload) {
  const response = await call(path, payload, cookie)
  const body = await response.json()
  assert.equal(response.status, 200, path + ' ' + JSON.stringify(body))
  return body
}

test('Customer has one service, own invoice history and sanitized incident status only', async (t) => {
  const { call, login, create, db } = await setup(t)
  const finance = await login('Finance')
  const a = await post(call, finance, 'customers', { ...client, name: 'A' })
  const b = await post(call, finance, 'customers', { ...client, name: 'B' })
  await create('Customer', 'a', { customerRef: a.id })
  await create('Customer', 'b', { customerRef: b.id })
  const ca = await login('a'),
    cb = await login('b')
  const issue = await post(call, ca, 'complaints', { title: 'Modem mati' })
  assert.equal(
    db.one('SELECT customer FROM tickets WHERE id=?', issue.id).customer,
    a.id,
  )
  assert.equal(
    (await call('complaints', { customer: a.id, title: 'Tes' }, cb)).status,
    422,
  )
  assert.equal((await call('payments', {}, ca)).status, 403)
  assert.equal((await call('tickets', {}, cb)).status, 403)
  for (const [cookie, own, count] of [
    [ca, a, 1],
    [cb, b, 0],
  ]) {
    const data = await read(call, cookie)
    assert.deepEqual(
      data.customers.map((c) => c.id),
      [own.id],
    )
    assert.deepEqual(
      data.invoices.map((i) => i.id),
      [own.invoice],
    )
    assert.equal(data.tickets.length, count)
    for (const t of data.tickets)
      assert.deepEqual(Object.keys(t).sort(), [
        'closed',
        'created',
        'id',
        'kind',
        'status',
      ])
    for (const k of [
      'users',
      'audit',
      'ledger',
      'sales',
      'notices',
      'routers',
      'metrics',
      'reports',
      'plans',
    ])
      assert.deepEqual(data[k], [])
    for (const k of ['phone', 'address', 'pppoe', 'sales', 'commission'])
      assert.ok(!(k in data.customers[0]))
    assert.ok(!('url' in data.invoices[0]))
  }
  await assert.rejects(create('Customer', 'unbound'), /registered customer/)
  await assert.rejects(create('NOCC', 'noarea'), /area for this NOCC account/)
})
test('NOCC area and router site, reassignment and independent PSB verification', async (t) => {
  const { db, call, login, create } = await setup(t, {
    routers: () => [{ site: 'POP1' }, { site: 'POP2' }],
  })
  const f = await login('Finance')
  const north = await post(call, f, 'customers', {
    ...client,
    state: 'Pemasangan',
    address: 'Rumah',
  })
  const south = await post(call, f, 'customers', { ...client, area: 'Selatan' })
  await create('NOCC', 'n', { area: 'Utara', site: 'POP1' })
  await create('NOCC', 's', { area: 'Selatan' })
  const second = await create('Teknisi', 'two')
  const n = await login('n'),
    s = await login('s'),
    one = await login('Teknisi'),
    two = await login('two')
  const st = await read(call, n)
  assert.deepEqual(
    st.customers.map((x) => x.id),
    [north.id],
  )
  assert.deepEqual(st.routers, [{ site: 'POP1' }])
  assert.equal(st.customers[0].price, undefined)
  assert.deepEqual((await read(call, s)).routers, [])
  assert.deepEqual((await read(call, s)).notices, [])
  const ticket = st.tickets[0],
    path = 'tickets/' + ticket.id
  const assign = { revision: 1, status: 'Diproses', technician: 2 }
  assert.equal((await call(path, assign, s)).status, 403)
  for (const route of ['reports', 'tickets', 'observations'])
    assert.equal((await call(route, { customer: south.id }, n)).status, 403)
  assert.equal((await call(path, assign, one)).status, 403)
  await post(call, n, path, assign)
  const state = await read(call, one)
  assert.deepEqual(
    state.customers.map((x) => x.id),
    [north.id],
  )
  assert.equal(state.customers[0].address, 'Rumah')
  for (const field of ['price', 'commission', 'dueDay', 'sales', 'pppoe'])
    assert.ok(!(field in state.customers[0]))
  assert.deepEqual((await read(call, two)).customers, [])
  assert.equal(
    (await call('observations', { customer: north.id }, one)).status,
    403,
  )
  await post(call, n, path, { ...assign, revision: 2, technician: second })
  assert.deepEqual((await read(call, one)).customers, [])
  const done = {
    status: 'Selesai',
    technician: second,
    revision: 3,
    resolution: 'Aktivasi diuji',
  }
  assert.equal((await call(path, done, two)).status, 403)
  assert.equal((await call(path, done, n)).status, 403)
  assert.equal(
    (await call(path, { ...done, status: 'Verifikasi' }, two)).status,
    422,
  )
  await post(call, two, 'work/' + ticket.id + '/start', {})
  await post(call, two, path, { ...done, status: 'Verifikasi' })
  assert.equal(
    db.one('SELECT count(*) n FROM invoices WHERE customer=?', north.id).n,
    0,
  )
  await post(call, n, path, { ...done, revision: 4, resolution: 'Diedit' })
  assert.deepEqual((await read(call, two)).customers, [])
  assert.deepEqual((await read(call, s)).reports, [])
  assert.equal((await read(call, n)).reports[0].details, 'Aktivasi diuji')
  assert.equal(
    db.one('SELECT count(*) n FROM invoices WHERE customer=?', north.id).n,
    1,
  )
  assert.equal((await call(path, { ...done, revision: 4 }, n)).status, 409)
})
test('Sales uses an active server price, cannot award commission or view another portfolio', async (t) => {
  const { db, call, login, create } = await setup(t)
  const a = await login('Admin'),
    sales = await login('Sales')
  const { id: planId } = await post(call, a, 'plans', {
    name: 'Basic',
    price: 150000,
  })
  const payload = {
    ...client,
    planId,
    price: 1,
    pppoe: 'unused',
    sales: 77,
    commission: 9999,
  }
  const { id: application } = await post(call, sales, 'customers', payload)
  assert.equal(db.one('SELECT count(*) n FROM customers').n, 0)
  const { customer: id } = await post(call, a, 'review/' + application, {
    decision: 'Approved',
    reason: 'Available',
    appointment: localDate(),
  })
  const customer = db.one('SELECT * FROM customers WHERE id=?', id)
  assert.equal(customer.price, 150000)
  assert.equal(customer.plan, 'Basic')
  assert.equal(customer.state, 'Pemasangan')
  assert.equal(customer.sales, 3)
  assert.equal(customer.commission, 0)
  assert.equal(customer.pppoe, null)
  await create('Sales', 'salestwo')
  const other = await login('salestwo')
  assert.deepEqual((await read(call, other)).customers, [])
  assert.equal((await call('customers/' + id, payload, other)).status, 403)
  await post(call, a, 'plans/' + planId + '/retire', {})
  assert.equal((await call('customers', payload, sales)).status, 422)
  assert.equal((await read(call, a)).ledger.length, 0)
})
test('Finance IDs separate maker and checker even with matching names, retries and commission payouts', async (t) => {
  const { db, call, login, create } = await setup(t)
  const second = await create('Finance', 'checker')
  const a = await login('Finance'),
    b = await login('checker')
  const { id, invoice } = await post(call, a, 'customers', {
    ...client,
    sales: 3,
    commission: 20000,
  })
  const payment = {
    invoice,
    date: localDate(),
    amount: client.price,
    account: 'Loket',
    via: 'Cash',
    reference: 'Test-1',
  }
  const receipt = await post(call, a, 'payments', payment)
  assert.equal((await post(call, b, 'payments', payment)).replayed, true)
  const check = 'reconcile/' + receipt.id
  assert.equal((await call(check, {}, a)).status, 403)
  const payout = { ...payment, reference: 'Test-2' }
  assert.equal((await call('payout/' + id, payout, b)).status, 409)
  await post(call, b, check, {})
  assert.equal((await call(check, {}, b)).status, 409)
  const entry = await post(call, b, 'payout/' + id, payout)
  assert.equal((await call('reconcile/' + entry.id, {}, b)).status, 403)
  await post(call, a, 'reconcile/' + entry.id, {})
  const cash = await post(call, a, 'cash', {
    ...payment,
    direction: 'Keluar',
    category: 'Material',
    reference: 'Test-3',
  })
  assert.equal((await call('reconcile/' + cash.id, {}, a)).status, 403)
  const review = db.one(
    'SELECT maker,checker FROM ledger_review WHERE entry=?',
    receipt.id,
  )
  assert.equal(review.maker, 4)
  assert.equal(review.checker, second)
  assert.equal(
    db.one('SELECT count(*) n FROM ledger WHERE invoice=?', invoice).n,
    1,
  )
})

test('Preview pauses all business writes including manual billing and collector input', async (t) => {
  const monitorToken = randomUUID(),
    { call, login, db } = await setup(t, { readOnly: true, monitorToken })
  const fin = await login('Finance'),
    admin = await login('Admin')
  assert.equal((await read(call, fin)).readOnly, true)
  for (const path of ['customers', 'cash', 'cycle', 'payments'])
    assert.equal((await call(path, client, fin)).status, 403)
  assert.equal((await call('users/2/toggle', {}, admin)).status, 403)
  assert.equal(
    (await call('monitor', {}, '', { authorization: 'Bearer ' + monitorToken }))
      .status,
    403,
  )
  assert.equal(db.one('SELECT count(*) n FROM customers').n, 0)
  assert.equal((await call('logout', {}, fin)).status, 200)
})
test('Admin can revoke all sessions without disabling user or revealing credentials', async (t) => {
  const { call, login } = await setup(t)
  const a = await login('Admin'),
    first = await login('Sales'),
    second = await login('Sales')
  const state = await read(call, a)
  assert.ok(state.users.every((u) => !u.hash && !u.password))
  await post(call, a, 'users/3/revoke', {})
  for (const cookie of [first, second])
    assert.equal((await call('state', null, cookie)).status, 401)
  const fresh = await login('Sales')
  assert.equal((await read(call, fresh)).me.enabled, 1)
})

test('missing staff MFA enrollment fails closed without creating a session', async (t) => {
  const { call, db, password } = await setup(t, {
    keys: new Map(),
    secure: true,
  })
  assert.equal((await (await call('auth-info')).json()).staffMfa, true)
  assert.equal(
    (await call('login', { email: 'Finance@demo.test', password })).status,
    401,
  )
  assert.equal(db.one('SELECT count(*) n FROM sessions').n, 0)
  assert.equal(
    db.one("SELECT count(*) n FROM audit WHERE action='Sign-in failed'").n,
    1,
  )
})

test('shared login accepts a valid staff code only once and issues one secure session', async (t) => {
  const keys = new Map([
    ['admin@demo.test', Buffer.from('12345678901234567890')],
  ])
  const { call, db, password } = await setup(t, { keys, secure: true })
  t.mock.method(Date, 'now', () => 59000)
  const info = await call('auth-info')
  assert.equal(info.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(info.headers.get('cache-control'), 'no-store')
  const credentials = { email: 'Admin@demo.test', password, otp: '287082' }
  const attempts = await Promise.all([
    call('login', credentials),
    call('login', credentials),
  ])
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 401])
  assert.match(
    attempts.find((r) => r.status === 200).headers.get('set-cookie'),
    /; Secure/,
  )
  assert.equal(db.one('SELECT count(*) n FROM sessions').n, 1)
})

test('Referrals are revocable, reviewed once, rejected sales still count and owners stay isolated', async (t) => {
  const { db, create, login, call, password } = await setup(t)
  const admin = await login('Admin'),
    sales = await login('Sales')
  const { id: planId } = await post(call, admin, 'plans', {
    name: 'Fiber',
    price: 120000,
  })
  const { code } = await post(call, sales, 'referral', {})
  await post(call, '', 'referral/' + code, {
    ...client,
    planId,
    sales: 1,
    price: 1,
  })
  const a = (await read(call, admin)).applications[0]
  assert.equal(a.sales, 3)
  assert.equal(a.price, 120000)
  assert.equal(a.source, 'Referral')
  await post(call, admin, 'review/' + a.id, {
    decision: 'Rejected',
    reason: 'No available port',
  })
  assert.equal(db.one('SELECT count(*) n FROM customers').n, 0)
  assert.equal(db.one('SELECT count(*) n FROM tickets').n, 0)
  assert.equal((await read(call, sales)).applications[0].decision, 'Rejected')
  await post(call, sales, 'referral', {})
  assert.equal((await call('referral/' + code)).status, 404)
  await create('Partner', 'agent')
  const partner = await login('agent')
  assert.equal((await read(call, partner)).applications.length, 0)
  assert.equal(
    (
      await call(
        'users',
        { name: 'Owner', password, role: 'Owner', email: 'another@demo.test' },
        admin,
      )
    ).status,
    403,
  )
  const uid = await create('Owner', 'director')
  const owner = await login('director')
  assert.equal((await call('users/' + uid + '/toggle', {}, admin)).status, 403)
  for (const cookie of [
    sales,
    partner,
    admin,
    await login('Finance'),
    await login('Teknisi'),
  ]) {
    assert.equal((await read(call, cookie)).performance, undefined)
    assert.equal((await call('attendance', {}, cookie)).status, 403)
  }
  const period = localDate().slice(0, 7)
  await post(call, owner, 'attendance', { period, rows: [[2, 24, 22, 1, 1]] })
  assert.equal(
    (
      await call(
        'attendance',
        {
          period,
          rows: [
            [2, 24, 19, 0, 0],
            [100, 1, 1, 0, 0],
          ],
        },
        owner,
      )
    ).status,
    422,
  )
  const kpi = (await read(call, owner)).performance
  assert.equal(kpi.find((r) => r.id === 2).hours.attended, 22)
  assert.equal(kpi.find((r) => r.id === 2).score, null)
  assert.equal(kpi.find((r) => r.id === 3).total, 1)
  assert.equal(kpi.find((r) => r.id === 3).rejected, 1)
})

test('Ticket conversations and private PDFs never cross customer boundaries, closed chat archives after 90 days', async (t) => {
  const { db, login, create, call } = await setup(t)
  const f = await login('Finance'),
    admin = await login('Admin')
  const a = await post(call, f, 'customers', client),
    b = await post(call, f, 'customers', client)
  await create('Customer', 'clientA', { customerRef: a.id })
  await create('Customer', 'clientB', { customerRef: b.id })
  const ca = await login('clientA'),
    cb = await login('clientB')
  const { id } = await post(call, admin, 'tickets', {
    customer: a.id,
    priority: 'Normal',
    title: 'Internal issue',
    kind: 'GGN',
  })
  const path = 'conversations/' + id
  await post(call, ca, path, { message: 'No signal' })
  await post(call, admin, path, { message: 'Checking now' })
  const data = await (await call(path, null, ca)).json()
  assert.equal(data.messages.length, 2)
  assert.equal(data.opening, null)
  assert.equal((await call(path, null, cb)).status, 403)
  assert.equal((await call(path, { message: 'Cross account' }, cb)).status, 403)
  const base = 'documents/' + a.invoice + '/'
  assert.equal((await call(base + 'invoice', null, cb)).status, 404)
  assert.equal((await call(base + 'receipt', null, ca)).status, 409)
  const first = await call(base + 'invoice', null, ca)
  assert.equal(first.headers.get('content-type'), 'application/pdf')
  const bytes = Buffer.from(await first.arrayBuffer())
  assert.equal(bytes.subarray(0, 4).toString(), '%PDF')
  await post(call, f, 'payments', {
    amount: client.price,
    date: localDate(),
    via: 'BCA',
    account: 'Test',
    reference: 'REF',
    invoice: a.invoice,
  })
  assert.equal((await call(base + 'receipt', null, ca)).status, 200)
  assert.deepEqual(
    Buffer.from(await (await call(base + 'invoice', null, ca)).arrayBuffer()),
    bytes,
  )
  const { archive } = await import('../server/portal.js')
  db.run(
    'UPDATE tickets SET closed=? WHERE id=?',
    new Date(Date.now() - 89 * 86400000).toISOString(),
    id,
  )
  db.tx(() => archive(db))
  assert.equal(db.one('SELECT count(*) n FROM messages').n, 2)
  assert.equal((await call(path, { message: 'Closed' }, ca)).status, 409)
  db.run(
    'UPDATE tickets SET closed=? WHERE id=?',
    new Date(Date.now() - 91 * 86400000).toISOString(),
    id,
  )
  db.tx(() => archive(db))
  assert.equal(db.one('SELECT count(*) n FROM messages').n, 0)
  assert.equal((await (await call(path, null, ca)).json()).messages.length, 0)
  assert.equal(
    (await (await call(path, null, admin)).json()).messages.length,
    2,
  )
})
test('Customer OTP follows a valid password, never issues a session early and cannot be replayed', async (t) => {
  let deliveries = []
  const { call, login, create, password } = await setup(t, {
    sendOtp: async (number, code) => deliveries.push({ number, code }),
  })
  const { id } = await post(call, await login('Finance'), 'customers', client)
  await create('Customer', 'twofactor', { customerRef: id })
  const credentials = { email: 'twofactor@demo.test', password }
  assert.equal(
    (await call('login', { ...credentials, password: 'wrong' })).status,
    401,
  )
  assert.equal(deliveries.length, 0)
  const step = await call('login', credentials)
  assert.equal(step.status, 202)
  assert.equal(step.headers.get('set-cookie'), null)
  const { challenge, simulation } = await step.json()
  assert.equal(simulation, undefined)
  assert.equal(deliveries[0].number, client.phone)
  assert.equal((await call('login', credentials)).status, 429)
  const payload = { ...credentials, challenge, otp: deliveries[0].code }
  assert.equal((await call('login', payload)).status, 200)
  assert.equal((await call('login', payload)).status, 401)
})
test('Monthly obligations, internal transfers, payroll privileges, two-person approval and one cash out per payment', async (t) => {
  const { db, login, call, create } = await setup(t)
  const checker = await create('Finance', 'check')
  const f = await login('Finance'),
    other = await login('check')
  const period = localDate().slice(0, 7),
    pay = {
      period,
      via: 'Cash',
      date: localDate(),
      account: 'Office',
      reference: 'Bill-01',
      amount: 1,
    }
  const { id } = await post(call, f, 'bills', {
    name: 'Bandwidth',
    period,
    dueDay: 31,
    amount: 750000,
  })
  await post(call, f, 'bills/' + id, pay)
  assert.equal(
    (await call('bills/' + id, { ...pay, reference: 'duplicate' }, f)).status,
    409,
  )
  assert.equal((await read(call, f)).ledger[0].amount, -750000)
  await post(call, f, 'transfers', {
    date: pay.date,
    origin: 'Field',
    destination: 'Office',
    amount: 50000,
    reference: 'Cash-01',
  })
  assert.equal((await read(call, f)).ledger.length, 1)
  const slip = {
    employee: 'TECH01',
    name: 'Tech',
    position: 'Engineer',
    base: 4000000,
    allowance: 500000,
    extra: 75000,
    deduction: 25000,
    period,
  }
  assert.equal((await call('payroll', slip, f)).status, 403)
  db.run('INSERT INTO payroll_access VALUES(4)')
  const row = await post(call, f, 'payroll', slip)
  const path = 'payroll/' + row.id
  assert.equal((await read(call, other)).payroll, undefined)
  assert.equal((await call(path + '/pdf', null, other)).status, 403)
  assert.equal((await call(path + '/approve', {}, f)).status, 403)
  db.run('INSERT INTO payroll_access VALUES(?)', checker)
  await post(call, other, path + '/approve', {})
  assert.equal((await call(path + '/pdf', null, f)).status, 200)
  await post(call, f, path + '/pay', { ...pay, reference: 'Payroll-01' })
  assert.equal(
    (await call(path + '/pay', { ...pay, reference: 'Payroll-02' }, f)).status,
    409,
  )
  assert.equal(
    db.one("SELECT amount FROM ledger WHERE reference='Payroll-01'").amount,
    -4550000,
  )
  assert.equal(
    (await read(call, f)).balances.find((b) => b.name === 'Office').balance,
    -5250000,
  )
})
test('Network scope, photos, work timing and standalone jobs follow assignments and service areas', async (t) => {
  const { db, create, login, call } = await setup(t)
  const { default: jpeg } = await import('jpeg-js')
  await create('NOCC', 'north', { area: 'Utara' })
  await create('NOCC', 'south', { area: 'Selatan' })
  const north = await login('north'),
    south = await login('south'),
    tech = await login('Teknisi')
  const f = await login('Finance')
  const asset = {
    name: 'Cabinet A',
    lat: -7,
    lon: 112,
    kind: 'ODP',
    ports: 8,
    used: 5,
    reserved: 1,
    damaged: 1,
    status: 'Normal',
    specification: '1:8',
    sampled: now(),
  }
  await post(call, north, 'network', { assets: [asset] })
  assert.equal(
    (await call('network', { assets: [{ ...asset, used: 7 }] }, north)).status,
    422,
  )
  assert.equal((await read(call, south)).assets.length, 0)
  assert.equal((await read(call, tech)).assets.length, 0)
  const { id: customer } = await post(call, f, 'customers', client)
  const { id } = await post(call, north, 'tickets', {
    customer,
    title: 'Service',
    priority: 'Normal',
    kind: 'GGN',
  })
  await post(call, north, 'tickets/' + id, {
    technician: 2,
    revision: 1,
    status: 'Diproses',
  })
  assert.equal((await read(call, tech)).assets[0].available, 1)
  await post(call, tech, 'work/' + id + '/start', {})
  const { photo } = await post(call, tech, 'photos/' + id, {
    photo:
      'data:image/jpeg;base64,' +
      jpeg
        .encode({ data: Buffer.from([255, 0, 0, 255]), width: 1, height: 1 })
        .data.toString('base64'),
  })
  assert.equal((await call('photos/' + photo, null, south)).status, 403)
  assert.equal(
    (await call('photos/' + photo, null, north)).headers.get('content-type'),
    'image/jpeg',
  )
  await post(call, tech, 'tickets/' + id, {
    technician: 2,
    revision: 2,
    status: 'Verifikasi',
    cause: 'LOS',
    resolution: 'Fixed',
    optical: '-20',
    port: '4',
    material: 'Cord',
  })
  const row = db.one('SELECT * FROM work WHERE ticket=?', id)
  assert.ok(row.finished >= row.started)
  const job = await post(call, tech, 'field', {
    area: 'Utara',
    location: 'Pole 1',
    category: 'Build ODP',
    details: 'Done',
    started: new Date(Date.now() - 60000).toISOString(),
    finished: now(),
  })
  assert.equal(
    (await call('field/' + job.id + '/verify', {}, south)).status,
    403,
  )
  await post(call, north, 'field/' + job.id + '/verify', {})
  assert.equal(
    (await call('field/' + job.id + '/verify', {}, north)).status,
    409,
  )
})
