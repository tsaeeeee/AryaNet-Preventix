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
  audit(db, actor, 'Terbitkan tagihan', id)
  notice(
    db,
    id,
    id,
    'Pelanggan',
    'Tagihan AryaNet • ' +
      id +
      '\n' +
      c.plan +
      ' · ' +
      period +
      '\nTotal ' +
      rupiah(c.price) +
      '\nJatuh tempo ' +
      due,
  )
  return id
}
export function cycle(db, day = localDate(), actor = 'Penjadwal') {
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
        'Pengingat pembayaran • ' +
          i.id +
          '\n' +
          rupiah(i.price) +
          ' · ' +
          (i.promised ? 'Janji bayar ' + i.promised : 'Jatuh tempo ' + i.due),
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
    'Tagihan sudah lunas',
    409,
  )
  if (status === 'Janji')
    check(
      promised && promised >= localDate(),
      'Isi tanggal janji mulai hari ini',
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
    'Tindak lanjut ' + status + (status === 'Janji' ? ' ' + promised : ''),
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
    'Checkout sandbox masih terbuka',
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
      'Tagihan sudah dibayar',
      409,
    )
    return { id: old.id, replayed: true }
  }
  check(i.price === p.amount, 'Nominal harus sama dengan tagihan', 422)
  check(
    p.date >= i.issued && p.date <= localDate(),
    'Tanggal pembayaran di luar rentang',
    422,
  )
  const id = next(db, 'PAY-' + p.date.replaceAll('-', ''))
  db.run(
    "INSERT INTO ledger(id,invoice,date,via,account,amount,category,reference,verifiedBy) VALUES (?,?,?,?,?,?,'Langganan',?,?)",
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
  audit(db, actor, 'Verifikasi pembayaran', id)
  notice(
    db,
    id,
    id,
    'Pelanggan',
    'Pembayaran diterima • ' +
      id +
      '\n' +
      i.id +
      ' · ' +
      i.plan +
      '\n' +
      p.via +
      ' · ' +
      rupiah(i.price) +
      '\nLunas · ' +
      p.date,
  )
  notice(
    db,
    id + ':finance',
    id,
    'Keuangan',
    'Konfirmasi pembayaran • ' +
      i.id +
      '\n' +
      p.via +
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
  check(p.date <= localDate(), 'Tanggal transaksi belum tiba', 422)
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
  audit(db, actor, 'Kas ' + p.direction, id)
  return { id }
}
export function payout(db, actor, id, input) {
  const c = check(db.one('SELECT * FROM commissions WHERE customer=?', id))
  check(!c.payout, 'Komisi sudah dibayarkan', 409)
  const paid = byId(db, 'ledger', c.receipt)
  check(input.date >= paid.date, 'Tanggal mendahului penerimaan', 422)
  return cashEntry(
    db,
    actor,
    {
      ...input,
      amount: c.amount,
      direction: 'Keluar',
      category: 'Komisi ' + id,
    },
    id,
  )
}
