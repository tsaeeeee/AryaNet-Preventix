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
    (
      await call(
        'customers',
        {
          ...client,
          phone: '081234566671',
          name: 'New applicant',
          planId,
          commission: 999,
        },
        sales,
      )
    ).status,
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
  assert.deepEqual(r.clocks, {
    uptime: 1700000001000,
    rx: 1700000002000,
    tx: 1700000003000,
  })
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
  const b = await post(call, finance, 'customers', {
    ...client,
    phone: '08111111112',
    name: 'B',
  })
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
  const south = await post(call, f, 'customers', {
    ...client,
    phone: '08111111113',
    area: 'Selatan',
  })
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
  assert.equal((await call('attendance', {}, owner)).status, 403)
  const payroll = await login('Finance')
  db.run('INSERT INTO payroll_access VALUES(4)')
  await post(call, payroll, 'attendance', { period, rows: [[2, 24, 22, 1, 1]] })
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
        payroll,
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
    b = await post(call, f, 'customers', {
      ...client,
      name: 'Second',
      phone: '08111111112',
    })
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
  await create('Owner', 'director')
  const owner = await login('director')
  assert.equal((await call(path + '/pdf', null, owner)).status, 200)
  assert.equal(db.one('SELECT pdf FROM payroll WHERE id=?', row.id).pdf, null)
  assert.equal((await call(path + '/pay', pay, owner)).status, 403)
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
  await create('Owner', 'director')
  const owner = await login('director')
  assert.equal((await call('photos/' + photo, null, owner)).status, 200)
  assert.equal((await call('photos/' + id, {}, owner)).status, 403)
  assert.equal((await read(call, owner)).assets[0].available, 1)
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

test('Chat separates inboxes, retries and read positions and paginates private ticket history', async (t) => {
  const { db, login, create, call } = await setup(t)
  const f = await login('Finance'),
    admin = await login('Admin')
  const { id: customer } = await post(call, f, 'customers', client)
  await create('Customer', 'cc', { customerRef: customer })
  await create('NOCC', 'other', { area: 'South' })
  await create('Owner', 'owner')
  const cc = await login('cc'),
    other = await login('other'),
    owner = await login('owner')
  const { id } = await post(call, admin, 'tickets', {
    customer,
    kind: 'GGN',
    priority: 'Normal',
    title: 'Private service detail',
  })
  const url = 'chats/' + id,
    get = async (path, cookie) => {
      const res = await call(path, null, cookie)
      assert.equal(res.status, 200)
      return res.json()
    }
  assert.equal((await get('chats', cc))[0].preview, null)
  assert.deepEqual(await get('chats', other), [])
  assert.equal((await call(url, null, other)).status, 403)
  assert.equal((await call('chats', null, f)).status, 403)
  const msg = { message: 'Loss of service', request: randomUUID() }
  const saved = await post(call, cc, url, msg)
  assert.deepEqual(await post(call, cc, url, msg), saved)
  assert.equal(
    (await call(url, { ...msg, message: 'New body' }, cc)).status,
    409,
  )
  assert.equal((await get('chats', admin))[0].unread, 1)
  assert.equal((await get('chats/unread', admin)).count, 1)
  assert.equal((await get('chats/unread', other)).count, 0)
  assert.equal((await get('chats', cc))[0].unread, 0)
  assert.equal((await get('chats', owner))[0].unread, 0)
  assert.equal((await get(url, owner)).messages[0].message, msg.message)
  assert.equal((await call(url, { message: 'Forbidden' }, owner)).status, 403)
  assert.equal(
    (await call(url + '/read', { latest: saved.id }, owner)).status,
    403,
  )
  await post(call, admin, url + '/read', { latest: saved.id })
  assert.equal((await get('chats/unread', admin)).count, 0)
  for (let i = 1; i <= 51; i++)
    db.run(
      'INSERT INTO messages(ticket,uid,message,created) VALUES(?,1,?,?)',
      id,
      'Update ' + i,
      now(),
    )
  const page = await get(url, cc)
  assert.equal(page.messages.length, 50)
  assert.equal(page.more, true)
  assert.equal(page.messages.at(-1).message, 'Update 51')
  const history = await get(url + '?before=' + page.messages[0].id, cc)
  assert.deepEqual(
    history.messages.map((m) => m.message),
    [msg.message, 'Update 1'],
  )
  const live = await get(url + '?after=' + page.messages.at(-2).id, cc)
  assert.deepEqual(live.messages, [page.messages.at(-1)])
  assert.equal((await get('chats', cc))[0].unread, 51)
  await post(call, cc, url + '/read', { latest: live.messages[0].id })
  await post(call, cc, url + '/read', { latest: saved.id })
  assert.equal((await get('chats', cc))[0].unread, 0)
  db.run('UPDATE tickets SET closed=? WHERE id=?', now(), id)
  const ticket = await post(call, cc, 'complaints', {
    title: 'New customer issue',
  })
  assert.equal(
    (await get('chats', admin)).find((t) => t.id === ticket.id).unread,
    1,
  )
  assert.equal((await get('chats/unread', admin)).count, 1)
  await post(call, admin, 'chats/' + ticket.id + '/read', { latest: 0 })
  assert.equal((await get('chats/unread', admin)).count, 0)
})

test('Owner receives cross-area operational records and documents, never mutation rights or checkout links', async (t) => {
  const { call, login, create, db } = await setup(t)
  await create('Owner', 'owner')
  const owner = await login('owner'),
    f = await login('Finance'),
    admin = await login('Admin')
  db.run('INSERT INTO payroll_access VALUES(4)')
  const north = await post(call, f, 'customers', client)
  const south = await post(call, f, 'customers', {
    ...client,
    phone: '08111111113',
    area: 'South',
  })
  for (const c of [north, south])
    await post(call, admin, 'tickets', {
      kind: 'GGN',
      title: 'Signal',
      customer: c.id,
      priority: 'Normal',
    })
  const additional = await post(call, admin, 'users', {
    name: 'Named officer',
    role: 'Finance',
    email: 'named@demo.test',
    password: randomUUID(),
    demoPayroll: true,
  })
  assert.ok(!db.one('SELECT 1 FROM payroll_access WHERE uid=?', additional.id))
  const d = await read(call, owner)
  assert.equal(d.readOnly, true)
  assert.equal(d.tickets.length, 2)
  assert.equal(d.customers.length, 2)
  assert.equal(d.invoices.length, 2)
  assert.ok(d.invoices.every((i) => !('url' in i)))
  for (const key of [
    'attendance',
    'payroll',
    'performance',
    'applications',
    'earnings',
    'overdue',
    'ledger',
    'bills',
    'jobs',
    'reports',
    'assets',
    'metrics',
    'notices',
    'routers',
  ])
    assert.ok(Array.isArray(d[key]), key)
  assert.equal(d.referral, undefined)
  assert.equal((await read(call, f)).performance, undefined)
  assert.equal(
    (await call('documents/' + north.invoice + '/invoice', null, owner)).status,
    200,
  )
  assert.equal(db.one('SELECT count(*) n FROM documents').n, 0)
  for (const route of [
    'attendance',
    'observations',
    'referral',
    'users',
    'cash',
    'payroll',
    'payments',
    'customers',
    'tickets',
    'reports',
    'cycle',
    'review/1',
    'map',
    'reconcile/1',
  ]) {
    const response = await call(route, {}, owner)
    assert.equal(response.status, 403, route)
    assert.match((await response.json()).error, /read-only/)
  }
  assert.equal((await call('logout', {}, owner)).status, 200)
})

test('Device and manual observations stay separate and technician charts are revoked on reassignment', async (t) => {
  const { recordRouters, prune } = await import('../server/telemetry.js')
  const monitorToken = randomUUID()
  const at = Date.now() - 120000
  const router = {
    name: 'Hub',
    site: 'POP1',
    clocks: { rx: at, tx: at + 2000, uptime: at + 3000 },
    rx: 0,
    tx: 53000,
    uptime: 4200,
  }
  const { call, login, create, db } = await setup(t, {
    monitorToken,
    routers: () => [router],
  })
  const f = await login('Finance'),
    tech = await login('Teknisi')
  await create('NOCC', 'north', { area: client.area, site: router.site })
  await create('NOCC', 'south', { area: 'South', site: 'POP2' })
  await create('Owner', 'owner')
  const noc = await login('north'),
    other = await login('south'),
    owner = await login('owner')
  const { id: customer } = await post(call, f, 'customers', client)
  const { id } = await post(call, noc, 'tickets', {
    customer,
    kind: 'GGN',
    priority: 'Normal',
    title: 'Field check',
  })
  const api = 'telemetry?minutes=15&target=' + customer + '&source=',
    path = api + 'collector',
    zabbix = 'telemetry?minutes=60&target=Hub&source=zabbix'
  const rows = async (url, cookie) => {
    const resp = await call(url, null, cookie)
    assert.equal(resp.status, 200, url)
    return (await resp.json()).rows
  }
  const input = {
    customer,
    ppp: 'Online',
    optic: 'Normal',
    rx: -17.2,
    temp: 40,
  }
  const headers = { authorization: 'Bearer ' + monitorToken }
  const base = Math.floor(at / 60000) * 60000
  for (const [offset, rx] of [
    [0, -19],
    [10, -18],
    [60000, null],
  ])
    assert.equal(
      (
        await call(
          'monitor',
          { ...input, rx, sampled: new Date(base + offset).toISOString() },
          '',
          headers,
        )
      ).status,
      200,
    )
  await post(call, noc, 'observations', input)
  assert.deepEqual(
    (await rows(path, owner)).map((m) => [m.at, m.rx]),
    [
      [base + 10, -18],
      [base + 60000, null],
    ],
  )
  assert.deepEqual(
    (await rows(api + 'field', noc)).map((m) => m.rx),
    [-17.2],
  )
  recordRouters(db, [router])
  recordRouters(db, [router])
  assert.deepEqual(
    (await rows(zabbix, noc)).map((m) => [m.at, m.value]),
    [
      [at, 0],
      [at + 2000, 53000],
      [at + 3000, 4200],
    ],
  )
  for (const cookie of [f, tech, other])
    for (const route of [path, zabbix])
      assert.equal((await call(route, null, cookie)).status, 403)
  const assign = { status: 'Diproses', revision: 1, technician: 2 }
  await post(call, noc, 'tickets/' + id, assign)
  assert.equal((await rows(path, tech)).length, 2)
  assert.equal((await rows(zabbix, tech)).length, 3)
  const next = await create('Teknisi', 'next')
  await post(call, noc, 'tickets/' + id, {
    ...assign,
    revision: 2,
    technician: next,
  })
  for (const route of [path, zabbix])
    assert.equal((await call(route, null, tech)).status, 403)
  assert.equal((await read(call, tech)).metrics.length, 0)
  db.run("UPDATE customers SET area='South' WHERE id=?", customer)
  assert.deepEqual(await rows(path, owner), [])
  prune(db, Date.now() + 86500000)
  assert.deepEqual(await rows(zabbix, owner), [])
})

test('Demo can delegate payroll to a named Finance user and never turns demo readings into hardware samples', async (t) => {
  const { login, call, create, db } = await setup(t, {
    demo: true,
    routers: () => [{ name: 'Demo', site: 'Test' }],
  })
  const admin = await login('Admin')
  const account = {
    name: 'Officer',
    email: 'named@demo.test',
    password: randomUUID(),
    role: 'Finance',
    demoPayroll: true,
  }
  const r = await post(call, admin, 'users', account)
  assert.ok(db.one('SELECT 1 FROM payroll_access WHERE uid=?', r.id))
  assert.equal(
    (await call('users', { ...account, email: 'Checker@demo.test' }, admin))
      .status,
    403,
  )
  await create('Owner', 'boss')
  const owner = await login('boss')
  const { id } = await post(call, await login('Finance'), 'customers', client)
  const t0 = Date.now() - 3000
  db.run(
    'INSERT INTO router_samples VALUES(?,?,?,?,?,?)',
    'Test',
    'Demo',
    'rx',
    1,
    t0,
    1000,
  )
  db.run(
    'INSERT INTO service_samples VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    id,
    'collector',
    Math.floor(t0 / 60000),
    t0,
    -19,
    39,
    'Online',
    'Normal',
    null,
    null,
    0,
  )
  for (const q of ['collector&target=' + id, 'zabbix&target=Demo']) {
    const result = await call('telemetry?minutes=60&source=' + q, null, owner)
    assert.equal(result.status, 200)
    assert.deepEqual((await result.json()).rows, [])
  }
})
test('Payroll preserves previous approval on revision, rejects stale approvals, cancels with full history', async (t) => {
  const { db, create, call, login } = await setup(t)
  const second = await create('Finance', 'second')
  db.run('INSERT INTO payroll_access VALUES(4),(?)', second)
  const f = await login('Finance'),
    b = await login('second')
  const slip = {
    employee: 'E1',
    name: 'Test',
    position: 'Tech',
    base: 1000000,
    extra: 0,
    deduction: 0,
    allowance: 0,
    period: localDate().slice(0, 7),
  }
  const { id } = await post(call, f, 'payroll', slip)
  const path = 'payroll/' + id
  await post(call, b, path + '/approve', {})
  await post(call, f, path + '/change', {
    ...slip,
    action: 'Revise',
    reason: 'Adjustment',
    extra: 50000,
  })
  const data = await read(call, b)
  assert.equal(data.payroll[0].net, 1050000)
  assert.equal(data.payroll[0].checker, null)
  assert.equal(data.slipHistory[0].snapshot.checker, second)
  assert.equal((await call(path + '/approve', {}, b)).status, 409)
  await post(call, b, path + '/approve', { version: 1 })
  await post(call, f, path + '/change', {
    action: 'Cancel',
    version: 1,
    reason: 'Wrong employee',
  })
  assert.equal((await call(path + '/approve', { version: 2 }, b)).status, 409)
  assert.equal((await call(path + '/pdf', null, b)).status, 409)
  assert.equal((await read(call, f)).slipHistory.length, 2)
})
test('Chat evidence is scoped, validated, idempotent and private after customer cutoff', async (t) => {
  const { db, create, call, login } = await setup(t)
  const { default: jpeg } = await import('jpeg-js')
  const f = await login('Finance'),
    admin = await login('Admin')
  const { id: customer } = await post(call, f, 'customers', client)
  await create('Customer', 'sub', { customerRef: customer })
  await create('NOCC', 'outside', { area: 'Elsewhere' })
  const sub = await login('sub'),
    other = await login('outside')
  const { id } = await post(call, sub, 'complaints', {
    title: 'Issue with router',
  })
  const url = 'chats/' + id
  const photo =
    'data:image/jpeg;base64,' +
    jpeg
      .encode({ width: 2, height: 2, data: Buffer.alloc(16, 100) })
      .data.toString('base64')
  const payload = { message: 'Photo', photo, request: randomUUID() }
  const sent = await post(call, sub, url, payload)
  assert.equal((await post(call, sub, url, payload)).id, sent.id)
  assert.equal(
    (await call(url, { ...payload, photo: undefined }, sub)).status,
    409,
  )
  assert.equal(
    (await call(url, { ...payload, photo: 'data:image/jpeg;base64,YWJj' }, sub))
      .status,
    422,
  )
  assert.equal(
    (await call(url, { ...payload, photo: 'x'.repeat(750001) }, sub)).status,
    422,
  )
  const path = 'chat-photo/' + sent.id
  assert.equal((await call(path, null, sub)).status, 200)
  assert.equal((await call(path, null, other)).status, 403)
  assert.equal((await call(path, null, f)).status, 403)
  assert.equal(
    (await (await call('chats/unread', null, admin)).json()).newest,
    sent.id,
  )
  db.run("UPDATE tickets SET closed='2020-01-01T01:00:00Z' WHERE id=?", id)
  assert.equal((await call(path, null, sub)).status, 404)
  assert.equal((await call(path, null, admin)).status, 200)
})
test('Owner can see health and figures but cannot post imports, schedule windows or approve', async (t) => {
  const { create, login, call } = await setup(t)
  await create('Owner', 'dir')
  const owner = await login('dir')
  for (const p of ['cash-import', 'maintenance', 'approvals', 'retry/sheets'])
    assert.equal((await call(p, {}, owner)).status, 403)
  assert.equal((await call('system', null, owner)).status, 200)
  assert.equal((await call('system', null, await login('Sales'))).status, 403)
  assert.ok((await read(call, owner)).profit)
  assert.equal((await call('health')).status, 200)
})

test('Infrastructure API scopes device, port and service data before serialization and revokes closed assignments', async (t) => {
  const units = [
    { serial: 'PRIVATE-1', customer: 'ARY-000001' },
    { serial: 'PRIVATE-2' },
  ]
  const routers = () =>
    ['North', 'South'].map((site) => ({
      site,
      name: site + ' OLT',
      kind: 'OLT',
      ports: [{ name: 'PON 1', onus: units }],
    }))
  const { call, login, create, db } = await setup(t, { routers })
  await create('Owner', 'owner')
  await create('NOCC', 'noc', { area: 'Utara', site: 'North' })
  const owner = await login('owner'),
    noc = await login('noc'),
    tech = await login('Teknisi')
  const path = 'infrastructure?device=North+OLT&port=PON+1'
  const get = async (c) => (await call(path, null, c)).json()
  assert.equal((await call(path, null, await login('Sales'))).status, 403)
  assert.equal((await call(path, null, tech)).status, 403)
  assert.equal((await get(owner)).devices.length, 2)
  assert.equal((await get(noc)).devices.length, 1)
  assert.equal(
    (await call(path.replace('North', 'South'), null, noc)).status,
    403,
  )
  assert.doesNotMatch(JSON.stringify(await read(call, owner)), /PRIVATE-/)
  const fin = await login('Finance')
  assert.equal((await call('customers', client, fin)).status, 200)
  const customer = db.one('SELECT id FROM customers').id
  units[0].customer = customer
  const id = db.one("SELECT id FROM users WHERE role='Teknisi'").id
  const reply = await call(
    'tickets',
    { customer, kind: 'GGN', title: 'Signal test', priority: 'Normal' },
    noc,
  )
  assert.equal(reply.status, 200)
  db.run('UPDATE tickets SET technician=? WHERE customer=?', id, customer)
  assert.deepEqual(
    (await get(tech)).onus.map((o) => o.serial),
    ['PRIVATE-1'],
  )
  assert.equal((await get(noc)).onus.length, 2)
  db.run('UPDATE tickets SET closed=? WHERE customer=?', now(), customer)
  assert.equal((await call(path, null, tech)).status, 403)
})
