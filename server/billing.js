import { earn, earnings } from './sales.js'
import { labelFor } from './labels.js'
import { z } from 'zod'
import {
  now,
  next,
  localDate,
  date,
  line,
  money,
  rupiah,
  byId,
  check,
  audit,
  notice,
} from './core.js'

export function issue(db, c, day, actor) {
  const period = day.slice(0, 7)
  if (
    c.state !== 'Aktif' ||
    !c.start ||
    c.start > day ||
    db.one('SELECT 1 FROM invoices WHERE customer=? AND period=?', c.id, period)
  )
    return
  const end = new Date(
    Date.UTC(+period.slice(0, 4), +period.slice(5), 0),
  ).getUTCDate()
  const planned =
    period + '-' + String(Math.min(c.dueDay, end)).padStart(2, '0')
  const due = c.start > planned ? c.start : planned
  const id = next(db, 'INV-' + period.replace('-', ''))
  db.run(
    'INSERT INTO invoices(id,customer,period,due,name,plan,price,issued) VALUES(?,?,?,?,?,?,?,?)',
    id,
    c.id,
    period,
    due,
    c.name,
    c.plan,
    c.price,
    day,
  )
  audit(db, actor, 'Issued invoice', id)
  notice(
    db,
    id,
    id,
    'Pelanggan',
    'AryaNet invoice • ' +
      id +
      '\n' +
      c.plan +
      ' · ' +
      period +
      '\nTotal ' +
      rupiah(c.price) +
      '\nDue date · ' +
      due,
  )
  return id
}
export function cycle(db, day = localDate(), actor = 'Scheduler') {
  let count = 0
  for (const c of db.all("SELECT * FROM customers WHERE state='Aktif'")) {
    if (issue(db, c, day, actor)) count++
  }
  const open = db.all(
    "SELECT i.* FROM invoices i JOIN customers c ON c.id=i.customer LEFT JOIN ledger l ON i.id=l.invoice WHERE l.id IS NULL AND c.state='Aktif' AND i.issued<?",
    day,
  )
  for (const i of open) {
    const diff = (Date.parse(i.promised || i.due) - Date.parse(day)) / 86400000
    if ([3, 0, -3].includes(diff))
      notice(
        db,
        i.id + ':remind:' + day,
        i.id,
        'Pelanggan',
        'Payment reminder • ' +
          i.id +
          '\n' +
          rupiah(i.price) +
          ' · ' +
          (i.promised
            ? 'Payment promised for ' + i.promised
            : 'Due date · ' + i.due),
      )
  }
  return { count }
}
export function followup(db, id, actor, input) {
  const { status, promised } = z
    .object({
      status: z.enum(['Janji', 'Carryover', 'Outstanding']),
      promised: date.nullish(),
    })
    .parse(input)
  byId(db, 'invoices', id)
  check(
    !db.one('SELECT 1 FROM ledger WHERE invoice=?', id),
    'This invoice has already been paid',
    409,
  )
  if (status === 'Janji')
    check(
      promised && promised >= localDate(),
      'Choose today or a later date for the promised payment',
      400,
    )
  db.run(
    'UPDATE invoices SET followup=?,promised=? WHERE id=?',
    status,
    status === 'Janji' ? promised : null,
    id,
  )
  audit(
    db,
    actor,
    'Updated follow-up · ' +
      labelFor(status) +
      (status === 'Janji' ? ' ' + promised : ''),
    id,
  )
}
const detail = z.object({
  date,
  via: z.enum(['BCA', 'BCA QRIS', 'Mandiri', 'Cash']),
  account: line,
  reference: line,
  amount: money,
})
export function manualPay(db, actor, input) {
  const data = detail.extend({ invoice: line }).parse(input)
  check(
    !db.one(
      "SELECT 1 FROM checkout WHERE invoice=? AND status IN ('waiting','open')",
      data.invoice,
    ),
    'A sandbox checkout is still open',
    409,
  )
  return settle(db, actor, data)
}
// Run inside a single write transaction for both manual payments and callbacks.
export function settle(db, actor, p) {
  const i = byId(db, 'invoices', p.invoice)
  const old = db.one('SELECT * FROM ledger WHERE invoice=?', p.invoice)
  if (old) {
    check(
      old.reference === p.reference &&
        old.amount === p.amount &&
        old.via === p.via &&
        old.account === p.account &&
        old.date === p.date,
      'This invoice has already been paid',
      409,
    )
    return { id: old.id, replayed: true }
  }
  check(i.price === p.amount, 'The amount must match the invoice total', 422)
  check(
    p.date >= i.issued && p.date <= localDate(),
    'Payment date must be between the issue date and today',
    422,
  )
  const id = next(db, 'PAY-' + p.date.replaceAll('-', ''))
  db.run(
    "INSERT INTO ledger(id,invoice,date,via,account,amount,category,reference,verifiedBy) VALUES (?,?,?,?,?,?,'Subscription',?,?)",
    id,
    p.invoice,
    p.date,
    p.via,
    p.account,
    p.amount,
    p.reference,
    actor,
  )
  db.run('UPDATE notices SET archived=1 WHERE entity=?', p.invoice)
  const c = byId(db, 'customers', i.customer)
  earn(db, c, i, id, p.date)
  if (
    c.sales &&
    c.commission > 0 &&
    !db.one('SELECT 1 FROM commissions WHERE customer=?', i.customer)
  ) {
    db.run(
      'INSERT INTO commissions(customer,sales,amount,receipt) VALUES(?,?,?,?)',
      i.customer,
      c.sales,
      c.commission,
      id,
    )
  }
  audit(db, actor, 'Recorded payment', id)
  notice(
    db,
    id,
    id,
    'Pelanggan',
    'Payment received • ' +
      id +
      '\n' +
      i.id +
      ' · ' +
      i.plan +
      '\n' +
      labelFor(p.via) +
      ' · ' +
      rupiah(i.price) +
      '\nPaid · ' +
      p.date,
  )
  notice(
    db,
    id + ':finance',
    id,
    'Keuangan',
    'Payment confirmation • ' +
      i.id +
      '\n' +
      labelFor(p.via) +
      ' · ' +
      rupiah(i.price) +
      '\n' +
      id +
      ' · ' +
      p.date,
  )
  return { id }
}
export function cashEntry(db, actor, input, commissionCustomer = null) {
  const p = detail
    .extend({ category: line, direction: z.enum(['Masuk', 'Keluar']) })
    .parse(input)
  check(
    p.date <= localDate(),
    'The transaction date cannot be in the future',
    422,
  )
  const id = next(db, 'KAS-' + p.date.replaceAll('-', ''))
  db.run(
    'INSERT INTO ledger(id,date,via,account,amount,category,reference,verifiedBy) VALUES(?,?,?,?,?,?,?,?)',
    id,
    p.date,
    p.via,
    p.account,
    p.direction === 'Keluar' ? -p.amount : p.amount,
    p.category,
    p.reference,
    actor,
  )
  if (commissionCustomer)
    db.run(
      'UPDATE commissions SET payout=? WHERE customer=?',
      id,
      commissionCustomer,
    )
  audit(db, actor, labelFor(p.direction), id)
  return { id }
}
export function payout(db, actor, id, input) {
  const c = check(db.one('SELECT * FROM commissions WHERE customer=?', id))
  check(!c.payout, 'This commission has already been paid', 409)
  const paid = byId(db, 'ledger', c.receipt)
  check(
    input.date >= paid.date,
    'The payout date cannot precede the payment date',
    422,
  )
  return cashEntry(
    db,
    actor,
    {
      ...input,
      amount: c.amount,
      direction: 'Keluar',
      category: 'Commission ' + id,
    },
    id,
  )
}

export function payFee(db, actor, id, input) {
  const fee = check(earnings(db, null, id)[0])
  check(
    fee.status === 'Ready to pay',
    'This fee is not cleared for payout',
    409,
  )
  check(input.date >= fee.paid, 'Payout cannot precede collection', 422)
  const out = cashEntry(db, actor, {
    ...input,
    amount: fee.amount,
    direction: 'Keluar',
    category: fee.kind + ' fee ' + fee.id,
  })
  db.run('UPDATE earnings SET payout=? WHERE id=?', out.id, id)
  audit(db, actor, 'Paid ' + fee.kind + ' fee', id)
  return out
}
