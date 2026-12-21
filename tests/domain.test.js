import { test } from 'node:test'
import assert from 'node:assert/strict'
import { database, localDate, byId } from '../server/core.js'
import {
  saveCustomer,
  createTicket,
  updateTicket,
  observe,
} from '../server/operations.js'
import {
  cycle,
  manualPay,
  payout,
  cashEntry,
  followup,
} from '../server/billing.js'
import { checkout, refresh } from '../server/sandbox.js'

const user = { name: 'Operator', role: 'Finance', id: 1 }
const technician = { name: 'Teknisi', role: 'Teknisi', id: 3 }
const ops = { name: 'NOCC', role: 'NOCC', id: 4, area: 'Area 1' }
const base = {
  name: 'Pengujian',
  area: 'Area 1',
  phone: '08000000001',
  plan: 'Fiber 20',
  price: 120000,
  dueDay: 31,
  state: 'Aktif',
}
const payment = {
  date: localDate(),
  via: 'Cash',
  amount: base.price,
  reference: 'UNIK',
  account: 'Petugas',
}
function fixture(t) {
  const db = database()
  t.after(() => db.close())
  db.run(
    "INSERT INTO users(name,email,role,hash) VALUES ('Operator','operator@example.test','Finance','x'),('Sales','sales@example.test','Sales','x'),('Teknisi','tech@example.test','Teknisi','x')",
  )
  db.run(
    "INSERT INTO users(name,email,role,area,hash) VALUES ('NOCC','noc@example.test','NOCC','Area 1','x')",
  )
  return db
}
test('WIB rolls over at 17 UTC, due dates clamp to month end and month runs are idempotent', (t) => {
  const db = fixture(t)
  assert.equal(localDate('2026-12-31T17:00:00Z'), '2027-01-01')
  const c = saveCustomer(db, user, base, null, '2024-01-31')
  assert.equal(c.invoice, 'INV-202401-0001')
  assert.equal(cycle(db, '2024-02-01').count, 1)
  assert.equal(cycle(db, '2024-02-02').count, 0)
  assert.equal(byId(db, 'invoices', 'INV-202402-0001').due, '2024-02-29')
  cycle(db, '2024-02-26')
  cycle(db, '2024-02-26')
  assert.equal(
    db.one("SELECT COUNT(*) n FROM notices WHERE event LIKE '%remind%'").n,
    1,
  )
})
test('service and invoice history stay separate across plan and suspension changes', (t) => {
  const db = fixture(t)
  const c = saveCustomer(db, user, base, null, '2025-01-01')
  const changed = { ...base, price: 200000, revision: 1, state: 'Suspend' }
  saveCustomer(db, user, changed, c.id, '2025-01-05')
  assert.equal(byId(db, 'invoices', c.invoice).price, base.price)
  assert.equal(cycle(db, '2025-02-01').count, 0)
  assert.throws(
    () => saveCustomer(db, user, changed, c.id),
    /record has changed/,
  )
})
test('a failed second record rolls back the entire registration', (t) => {
  const db = fixture(t)
  assert.throws(() =>
    db.tx(() => {
      saveCustomer(db, user, { ...base, pppoe: 'TEST' })
      saveCustomer(db, user, { ...base, pppoe: 'test' })
    }),
  )
  for (const table of ['customers', 'invoices', 'audit', 'notices'])
    assert.equal(db.one('SELECT count(*) n FROM ' + table).n, 0)
})
test('payment promises and carryover never count as cash. A receipt is posted only once', (t) => {
  const db = fixture(t)
  const { invoice } = saveCustomer(db, user, base)
  followup(db, invoice, user.name, { status: 'Janji', promised: localDate() })
  followup(db, invoice, user.name, { status: 'Carryover' })
  const p = { ...payment, invoice }
  assert.throws(
    () => manualPay(db, user.name, { ...p, amount: 1000 }),
    /amount must match/,
  )
  assert.equal(db.one('SELECT count(*) n FROM ledger').n, 0)
  const { id } = db.tx(() => manualPay(db, user.name, p))
  assert.deepEqual(
    db.tx(() => manualPay(db, user.name, p)),
    { id, replayed: true },
  )
  assert.throws(
    () => manualPay(db, user.name, { ...p, reference: 'new' }),
    /already been paid/,
  )
  assert.equal(db.one('SELECT SUM(amount) n FROM ledger').n, base.price)
  assert.equal(
    db.one(
      'SELECT count(*) n FROM notices WHERE entity=? AND archived=0',
      invoice,
    ).n,
    0,
  )
  const other = saveCustomer(db, user, base)
  assert.throws(
    () =>
      db.tx(() => manualPay(db, user.name, { ...p, invoice: other.invoice })),
    /UNIQUE/,
  )
  assert.throws(
    () => followup(db, invoice, user.name, { status: 'Janji' }),
    /already been paid/,
  )
})
test('one commission across billing periods, one payout and no double counting expenses', (t) => {
  const db = fixture(t)
  const { invoice, id } = saveCustomer(
    db,
    user,
    { ...base, sales: 2, commission: 25000 },
    null,
    '2025-01-01',
  )
  cycle(db, '2025-02-01')
  manualPay(db, user.name, { ...payment, invoice })
  manualPay(db, user.name, {
    ...payment,
    invoice: 'INV-202502-0001',
    reference: 'second',
  })
  assert.equal(db.one('SELECT count(*) n FROM commissions').n, 1)
  const pay = () =>
    db.tx(() => payout(db, user.name, id, { ...payment, reference: 'third' }))
  pay()
  assert.throws(pay, /commission has already been paid/)
  cashEntry(db, user.name, {
    ...payment,
    reference: 'fourth',
    direction: 'Keluar',
    amount: 15000,
    category: 'Transport',
  })
  assert.equal(db.one('SELECT sum(amount) n FROM ledger').n, 200000)
})
test('sales registration waits for PSB and cannot self-award. Closing once creates invoice and technical report', (t) => {
  const db = fixture(t)
  db.run("INSERT INTO plans(name,price) VALUES ('Basic',125000)")
  const { id, invoice } = saveCustomer(
    db,
    { name: 'Sales', id: 2, role: 'Sales' },
    { ...base, planId: 1, commission: 5000 },
  )
  assert.equal(invoice, undefined)
  assert.equal(byId(db, 'customers', id).commission, 0)
  const ticket = db.one("SELECT * FROM tickets WHERE kind='PSB'")
  const assign = { technician: 3, status: 'Diproses', revision: 1 }
  assert.throws(
    () => updateTicket(db, { ...user, role: 'Admin' }, ticket.id, assign),
    /Access denied/,
  )
  updateTicket(db, ops, ticket.id, assign)
  updateTicket(db, technician, ticket.id, {
    technician: 3,
    status: 'Verifikasi',
    revision: 2,
    resolution: 'Aktivasi diuji',
  })
  const close = () =>
    db.tx(() =>
      updateTicket(db, ops, ticket.id, {
        technician: 3,
        status: 'Selesai',
        revision: 3,
      }),
    )
  close()
  assert.throws(close, /already closed/)
  assert.equal(db.one('SELECT count(*) n FROM invoices').n, 1)
  assert.equal(db.one('SELECT ticket FROM reports').ticket, ticket.id)
  assert.equal(byId(db, 'customers', id).state, 'Aktif')
  assert.ok(
    !db
      .all('SELECT message FROM notices')
      .some((n) => n.message.includes(base.phone)),
  )
})
test('ACS age alone, uncorroborated outage, maintenance and suspend cannot create incidents', (t) => {
  const db = fixture(t)
  const { id } = saveCustomer(db, user, base)
  for (const [n, ppp, optic, maintenance] of [
    [20, 'Online', 'Normal', false],
    [15, 'Offline', 'Unknown', false],
    [10, 'Offline', 'LOS', true],
    [5, 'Offline', 'LOS', true],
  ]) {
    observe(db, {
      customer: id,
      ppp,
      optic,
      maintenance,
      lastInform: '2025-01-01T00:00:00Z',
      sampled: new Date(Date.now() - n * 60000).toISOString(),
    })
  }
  saveCustomer(db, user, { ...base, state: 'Suspend', revision: 1 }, id)
  for (const n of [5, 0])
    observe(db, {
      customer: id,
      ppp: 'Offline',
      optic: 'LOS',
      sampled: new Date(Date.now() - n * 60000).toISOString(),
    })
  assert.equal(db.one('SELECT COUNT(*) n FROM tickets').n, 0)
})
test('two corroborating samples trigger only one ticket. Ignore replay and stale signals', (t) => {
  const db = fixture(t)
  const { id } = saveCustomer(db, user, base)
  const time = Date.now()
  const signal = (n) =>
    db.tx(() =>
      observe(db, {
        customer: id,
        ppp: 'Offline',
        optic: 'LOS',
        sampled: new Date(time - n * 1000).toISOString(),
      }),
    )
  signal(1100)
  signal(330)
  assert.equal(db.one('SELECT COUNT(*) n FROM tickets').n, 0)
  const opened = signal(30)
  assert.match(opened.id, /^GGN-/)
  assert.equal(signal(50).ignored, true)
  signal(0)
  assert.equal(db.one('SELECT COUNT(*) n FROM tickets').n, 1)
  assert.throws(
    () =>
      db.tx(() =>
        createTicket(db, user.name, {
          kind: 'GGN',
          title: 'Gangguan duplikat',
          customer: id,
          priority: 'Normal',
        }),
      ),
    /UNIQUE/,
  )
  updateTicket(db, ops, opened.id, {
    technician: 3,
    status: 'Diproses',
    revision: 1,
  })
  assert.throws(
    () =>
      updateTicket(db, technician, opened.id, {
        revision: 2,
        technician: 3,
        status: 'Verifikasi',
        resolution: 'Selesai',
      }),
    /technician report/,
  )
})
test('sandbox checks server status, identity, nominal, currency and fraud before settlement', async (t) => {
  const db = fixture(t)
  const { invoice } = saveCustomer(db, user, base)
  let order
  const request = async (_, url, body) => {
    order = body.transaction_details.order_id
    assert.ok(!JSON.stringify(body).includes(base.name))
    return { redirect_url: 'https://app.sandbox.midtrans.com/test' }
  }
  await checkout(db, user, invoice, '', request)
  assert.throws(
    () => manualPay(db, user.name, { invoice, ...payment }),
    /sandbox/,
  )
  const good = {
    transaction_status: 'settlement',
    status_code: '200',
    currency: 'IDR',
    gross_amount: '120000.00',
    transaction_id: 'demo',
    order_id: order,
  }
  const verify = (change = {}) =>
    refresh(db, invoice, '', async () => ({ ...good, ...change }))
  for (const change of [
    { currency: 'USD' },
    { gross_amount: '12000.00' },
    { order_id: 'wrong' },
  ])
    await assert.rejects(verify(change))
  for (const change of [
    { transaction_status: 'pending' },
    { status_code: '202' },
    { fraud_status: 'challenge' },
  ])
    assert.equal((await verify(change)).status, 'unpaid')
  assert.equal(db.one('SELECT COUNT(*) n FROM ledger').n, 0)
  await Promise.all([verify(), verify()])
  assert.equal(db.one('SELECT COUNT(*) n FROM ledger').n, 1)
  assert.equal(db.one('SELECT maker FROM ledger_review').maker, user.id)
})

test('receipt metadata stays stable after changing customer area and login', (t) => {
  const db = fixture(t)
  const { id, invoice } = saveCustomer(db, user, { ...base, pppoe: 'old' })
  const receipt = manualPay(db, user.name, { ...payment, invoice })
  saveCustomer(
    db,
    user,
    { ...base, area: 'new', pppoe: 'new', revision: 1 },
    id,
  )
  const old = db.one(
    'SELECT * FROM receipt_customers WHERE receipt=?',
    receipt.id,
  )
  assert.equal(old.area, base.area)
  assert.equal(old.pppoe, 'old')
})
test('invalid sandbox link fails closed and does not prevent retry', async (t) => {
  const db = fixture(t)
  const { invoice } = saveCustomer(db, user, base)
  await assert.rejects(
    checkout(db, user, invoice, '', async () => ({
      redirect_url: 'https://example.test/wrong',
    })),
  )
  assert.equal(db.one('SELECT status FROM checkout').status, 'closed')
  assert.equal(db.one('SELECT COUNT(*) n FROM ledger').n, 0)
  const url = 'https://app.sandbox.midtrans.com/retry'
  assert.equal(
    (
      await checkout(db, user, invoice, '', async () => ({
        redirect_url: url,
      }))
    ).url,
    url,
  )
})

test('system drafts use English without translating customer-entered names or plans', (t) => {
  const db = fixture(t)
  const { id, invoice } = saveCustomer(db, user, { ...base, plan: 'Rumah 25' })
  const getDraft = (target) =>
    db.one(
      'SELECT message FROM notices WHERE target=? ORDER BY id DESC LIMIT 1',
      target,
    ).message
  assert.match(getDraft('Pelanggan'), /^AryaNet invoice .*Rumah 25.*Due date/s)
  createTicket(
    db,
    'Operator',
    { kind: 'GGN', priority: 'Tinggi', title: 'Lampu merah', customer: id },
    'Pelanggan',
  )
  assert.match(
    getDraft('Teknis'),
    /^Service issue .*Priority · High · New.*Technician · Unassigned.*Source · Customer/s,
  )
  assert.equal(db.one('SELECT title FROM tickets').title, 'Lampu merah')
  manualPay(db, user.name, { invoice, ...payment })
  assert.match(getDraft('Pelanggan'), /^Payment received .*Paid · /s)
  assert.match(getDraft('Keuangan'), /^Payment confirmation /)
})
