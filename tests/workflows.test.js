import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { database, localDate } from '../server/core.js'
import { review, saveCustomer, observe } from '../server/operations.js'
import { maintenance } from '../server/controls.js'
import { importCash } from '../server/imports.js'
import { requestChange, decide, bookState } from '../server/books.js'
import { dashboard, reconcile } from '../server/access.js'
import {
  health,
  snapshot,
  deliver,
  connector,
  scheduler,
  pulse,
} from '../server/jobs.js'
import { probe } from '../deploy/check-health.mjs'
import { advance } from '../src/alerts.js'
import { profit } from '../server/profit.js'

const f = { id: 1, role: 'Finance', name: 'Cashier' },
  other = { id: 2, role: 'Finance', name: 'Reviewer' }
function fixture(t) {
  const db = database()
  t.after(() => db.close())
  for (const role of ['Finance', 'Finance', 'Admin', 'Sales'])
    db.run(
      'INSERT INTO users(name,role,email,hash) VALUES(?,?,?,?)',
      role,
      role,
      crypto.randomUUID(),
      'test',
    )
  db.run("INSERT INTO plans(name,price) VALUES ('Fiber',100000)")
  return db
}
const input = {
  name: 'User',
  phone: '08123456789',
  area: 'Area',
  address: 'Jl. Mawar 3',
  plan: 'Fiber',
  price: 100000,
  state: 'Aktif',
  planId: 1,
  dueDay: 10,
}
test('Identical approved reapplication cannot register twice. Partial matches need a recorded review', (t) => {
  const db = fixture(t),
    sales = { id: 4, role: 'Sales', name: 'Rep' },
    admin = { id: 3, role: 'Admin', name: 'Admin' }
  const approve = (id) =>
    db.tx(() =>
      review(db, admin, id, {
        decision: 'Approved',
        reason: 'OK',
        appointment: localDate(),
      }),
    )
  approve(saveCustomer(db, sales, input).id)
  const second = saveCustomer(db, sales, {
    ...input,
    phone: '+628123456789',
    address: 'jl MAWAR   3',
  }).id
  assert.throws(() => approve(second), /Duplicate service/)
  assert.equal(db.one('select count(*) n from tickets').n, 1)
  assert.equal(db.one('select count(*) n from customers').n, 1)
  assert.throws(() => saveCustomer(db, f, input), /Duplicate service/)
  const otherSite = { ...input, address: 'Second location' }
  assert.throws(() => saveCustomer(db, f, otherSite), /Possible match/)
  const next = saveCustomer(db, f, {
    ...otherSite,
    matchReason: 'Checked additional location',
  })
  assert.throws(
    () =>
      saveCustomer(
        db,
        f,
        { ...input, revision: 1, matchReason: 'Cannot override' },
        next.id,
      ),
    /Duplicate service/,
  )
  assert.ok(
    db.one(
      "select 1 from audit where action like 'Reviewed possible duplicate%'",
    ),
  )
})
const header = 'DATE;AMOUNT;VIA;A/N;REFERENCE;CATEGORY'
const csv =
  header +
  '\n2024-01-03;100000;Cash;"Office; desk";X1;Langganan bulanan\n2024-01-04;-40000;BCA;Account;X2;Listrik'
function load(db) {
  const p = importCash(db, f, { csv })
  assert.equal(p.valid, true)
  assert.equal(p.net, 60000)
  db.tx(() => importCash(db, f, { csv, commit: p.token }))
  return p
}
test('Cash preview catches invalid and duplicate rows, stale imports roll back, historical cash stays separate', (t) => {
  const db = fixture(t)
  assert.equal(importCash(db, f, { csv: csv.replace('X2', 'x1') }).valid, false)
  assert.equal(
    importCash(db, f, { csv: csv.replace('-40000', '-0.1') }).valid,
    false,
  )
  assert.equal(db.all('select * from ledger').length, 0)
  const p = load(db)
  assert.throws(
    () => db.tx(() => importCash(db, f, { csv, commit: p.token })),
    /Preview/,
  )
  assert.equal(db.all('select * from ledger').length, 2)
  assert.equal(db.all('select * from invoices').length, 0)
  const d = dashboard(db, f, '2024-01', () => [])
  bookState(db, d)
  assert.equal(d.profit.net, 60000)
  assert.equal(d.profit.margin, 60)
  assert.equal(d.ledger[1].account, 'Office; desk')
})
test('Reversal requires independent review, posts once and offsets original income', (t) => {
  const db = fixture(t)
  load(db)
  const target = db.one("select id from ledger where reference='X1'").id
  const { id } = requestChange(db, f, {
    action: 'Reverse',
    target,
    reason: 'Duplicate bank entry',
  })
  const approve = (u) =>
    db.tx(() => decide(db, u, id, { decision: 'Approved' }))
  assert.throws(() => approve(f), /Another Finance/)
  approve(other)
  assert.throws(() => approve(other), /Already reviewed/)
  assert.throws(
    () => requestChange(db, f, { action: 'Reverse', target, reason: 'Retry' }),
    /Already reversed/,
  )
  assert.equal(db.one('select sum(amount) n from ledger').n, -40000)
  const d = dashboard(db, f, localDate().slice(0, 7), () => [])
  bookState(db, d)
  assert.equal(d.profit.revenue, -100000)
})
test('Closing blocks backdated writes until a separately approved reopening', (t) => {
  const db = fixture(t)
  load(db)
  const change = (action) =>
    requestChange(db, f, {
      action,
      target: '2024-01',
      reason: 'January review',
    }).id
  assert.throws(() => change('Close'), /Reconcile/)
  for (const r of db.all('SELECT id FROM ledger')) reconcile(db, other, r.id)
  const approve = (id) =>
    db.tx(() => decide(db, other, id, { decision: 'Approved' }))
  approve(change('Close'))
  const transfer = () =>
    db.run("INSERT INTO transfers VALUES('test','r','2024-01-01',1,'A','B',1)")
  assert.throws(transfer, /Period is closed/)
  assert.throws(() => db.run('UPDATE ledger SET amount=1'), /Period is closed/)
  const id = change('Reopen')
  assert.throws(transfer, /Period is closed/)
  approve(id)
  transfer()
})
test('Area maintenance suppresses incidents, does not bridge samples across downtime', (t) => {
  const db = fixture(t)
  const { id } = saveCustomer(db, f, input)
  const routes = {}
  maintenance(db, (k, roles, fn) => {
    routes[k] = fn
  })
  const u = { ...f, area: 'Area' }
  const time = Date.now(),
    iso = (offset) => new Date(time + offset).toISOString()
  const sample = (offset) =>
    observe(db, {
      customer: id,
      sampled: iso(offset),
      ppp: 'Offline',
      optic: 'LOS',
    })
  sample(-310000)
  const window = {
    customer: id,
    starts: iso(-305000),
    ends: iso(500000),
    reason: 'POP work',
  }
  assert.throws(
    () => routes.maintenance({ ...u, area: 'Elsewhere' }, window),
    /Outside/,
  )
  const w = routes.maintenance(u, window)
  sample(-1000)
  assert.equal(db.one('select maintenance from metrics').maintenance, 1)
  routes['maintenance/:id/cancel'](u, {}, w.id)
  sample(1000)
  assert.equal(db.all('select * from tickets').length, 0)
})
test('Online snapshots restore records, rotate only managed files and detect stale scheduler jobs', async (t) => {
  const db = fixture(t)
  load(db)
  const dir = mkdtempSync(join(tmpdir(), 'snap-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (let n = 0; n < 3; n++)
    await snapshot(db, dir, 2, Date.now() - 86400000 * (2 - n))
  assert.equal(readdirSync(dir).filter((f) => f.endsWith('.sqlite')).length, 2)
  const copy = new DatabaseSync(
    join(dir, 'preventix-' + localDate() + '.sqlite'),
    { readOnly: true },
  )
  assert.equal(copy.prepare('SELECT count(*) n FROM ledger').get().n, 2)
  copy.close()
  for (const k of ['backup', 'archive', 'scheduler']) pulse(db, k, true)
  assert.equal(health(db, true).ok, true)
  assert.equal(health(db, true, Date.now() + 200000).ok, false)
})
test('Failed backups degrade health and external probes alert when the app is down', async (t) => {
  const db = fixture(t)
  for (const k of ['archive', 'scheduler', 'backup'])
    pulse(db, k, true, Date.now() - 1000)
  assert.equal(health(db, true).ok, true)
  db.run("UPDATE heartbeat SET success=NULL WHERE job='backup'")
  await scheduler(db, { BACKUP_DIR: '.', BACKUP_KEEP: '0' }).tick()
  assert.equal(health(db, true).ok, false)
  assert.equal(
    health(db, true).jobs.find((j) => j.job === 'backup').failure,
    'Failed',
  )
  let alert
  assert.equal(
    await probe(
      'https://example.test',
      (p) => (alert = p),
      async () => {
        throw Error('offline')
      },
    ),
    false,
  )
  assert.equal(alert.status, 'unhealthy')
})
test('Delivery survives a lost acknowledgement, retries with the same transaction key and drains once', async (t) => {
  const db = fixture(t)
  load(db)
  const ids = new Set()
  let n = 0
  const send = connector(
    'https://example.test',
    'x'.repeat(32),
    async (url, options) => {
      const { key } = JSON.parse(options.body)
      ids.add(key)
      return { ok: true, json: async () => ({ key: ++n === 1 ? 'lost' : key }) }
    },
  )
  await deliver(db, 'sheets', send, 100)
  await deliver(db, 'sheets', send, 100)
  assert.equal(await deliver(db, 'sheets', send, 110), false)
  assert.equal(await deliver(db, 'sheets', send, 60101), true)
  assert.equal(await deliver(db, 'sheets', send, 70101), false)
  assert.equal(ids.size, 2)
  assert.equal(n, 3)
})
test('Chat alert cursor suppresses initial, repeated and already read events', () => {
  const first = advance(null, { count: 2, newest: 3 })
  assert.equal(first.notify, false)
  const fresh = advance(first.last, { count: 1, newest: 5 })
  assert.ok(fresh.notify)
  assert.equal(advance(fresh.last, { count: 1, newest: 5 }).notify, false)
  assert.equal(advance(fresh.last, { count: 0, newest: 6 }).notify, false)
  assert.ok(advance(fresh.last, { count: 1, opening: 18 }).notify)
})
test('P&L counts refunds against income, excludes double counting and handles an empty month', () => {
  const p = profit([
    { category: 'Subscription', amount: 200 },
    {
      category: 'Reversal',
      originalCategory: 'Subscription',
      originalAmount: 200,
      amount: -200,
    },
    { category: 'Gaji', amount: -20 },
  ])
  assert.equal(p.net, -20)
  assert.equal(p.margin, null)
  assert.equal(p.costs[4].amount, 20)
  assert.equal(profit([]).margin, null)
})
test('Notification delivery respects browser permission and deduplicates two tabs', async (t) => {
  const { notifyChat } = await import('../src/alerts.js')
  const store = new Map([['alerts-1', 'on']])
  const sent = []
  class Notification {
    static permission = 'denied'
    constructor(title, opts) {
      sent.push({ title, opts })
    }
  }
  t.after(() => {
    delete globalThis.window
    delete globalThis.Notification
    delete globalThis.localStorage
  })
  globalThis.window = { Notification }
  globalThis.Notification = Notification
  globalThis.localStorage = {
    getItem: (k) => store.get(k),
    setItem: (k, v) => store.set(k, v),
  }
  const event = (n) => notifyChat(1, { newest: n, count: 1 }, () => {})
  await event(1)
  await event(2)
  assert.equal(sent.length, 0)
  Notification.permission = 'granted'
  await Promise.all([event(3), event(3)])
  assert.equal(sent.length, 1)
  assert.equal(sent[0].opts.body, 'Open Chat to read the update.')
})
test('Cash mirror handles lost responses as updates by transaction ID and rejects unknown credentials', async () => {
  const { runInNewContext } = await import('node:vm')
  const { readFileSync } = await import('node:fs')
  const rows = []
  const sheet = {
    getLastRow: () => rows.length,
    appendRow: (r) => rows.push(r),
    getRange: (start) => ({
      getValue: () => rows[start === 'A1' ? 0 : start - 1][0],
      createTextFinder: (key) => ({
        matchEntireCell: () => ({
          findNext: () => {
            const n = rows.findIndex((r) => r[0] === key)
            return n < 0 ? null : { getRow: () => n + 1 }
          },
        }),
      }),
      setNumberFormats: () => {},
      setValues: (values) => {
        rows[start - 1] = values[0]
      },
    }),
  }
  const post = runInNewContext(
    readFileSync(new URL('../deploy/cash-mirror.gs', import.meta.url), 'utf8') +
      '\ndoPost',
    {
      PropertiesService: {
        getScriptProperties: () => ({
          getProperty: (k) => (k === 'TOKEN' ? 'fixture' : 'sheet'),
        }),
      },
      LockService: {
        getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }),
      },
      SpreadsheetApp: {
        openById: () => ({ getSheetByName: () => sheet }),
        flush: () => {},
      },
      ContentService: {
        createTextOutput: (r) => ({ setMimeType: () => r }),
        MimeType: { JSON: 'json' },
      },
    },
  )
  const send = (token, amount) =>
    post({
      postData: {
        contents: JSON.stringify({
          token,
          key: 'sheets-ABC-1',
          row: {
            id: 'ABC-1',
            reference: '=1+1',
            category: 'Material',
            amount,
            via: 'Cash',
            date: '2025-01-01',
          },
        }),
      },
    })
  assert.throws(() => send('invalid', 2))
  send('fixture', 1)
  send('fixture', 2)
  assert.equal(rows.length, 2)
  assert.equal(rows[1][4], 2)
  assert.equal(rows[1][5], "'=1+1")
})
