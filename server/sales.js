import { randomBytes } from 'node:crypto'
import { audit, check, next } from './core.js'

export const monthlyFee = 25000
const monthIndex = (s) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7))

// Only reviewed contracts participate. Legacy negotiated commissions remain intact.
export function earn(db, c, invoice, receipt, paid) {
  const application = db.one(
    "SELECT sales FROM applications WHERE customer=? AND decision='Approved'",
    c.id,
  )
  if (!application || !c.start) return
  const rep = application.sales
  function entry(kind, period, amount, hold = 0) {
    db.run(
      'INSERT INTO earnings(id,customer,sales,kind,period,receipt,amount,hold) VALUES(?,?,?,?,?,?,?,?)',
      next(db, 'FEE', 7),
      c.id,
      rep,
      kind,
      period,
      receipt,
      amount,
      hold,
    )
  }
  if (
    !db.one(
      "SELECT 1 FROM earnings WHERE customer=? AND kind='Acquisition'",
      c.id,
    )
  ) {
    const period = paid.slice(0, 7)
    const n = db.one(
      "SELECT count(*) n FROM earnings WHERE sales=? AND kind='Acquisition' AND period=?",
      rep,
      period,
    ).n
    // The fifth confirmed acquisition includes the catch-up from 300k to 500k.
    entry('Acquisition', period, n < 4 ? 75000 : n === 4 ? 200000 : 100000)
  }
  const offset = monthIndex(invoice.period) - monthIndex(c.start)
  if (offset >= 1 && offset <= 12)
    entry(
      'Monthly',
      invoice.period,
      monthlyFee,
      Number(monthIndex(paid) - monthIndex(c.start) > 12),
    )
}
export function earnings(db, sales = null, id = null) {
  return db.all(
    `SELECT e.*, l.date AS paid, c.name, i.id AS invoice, u.name AS rep,
 CASE WHEN e.payout IS NOT NULL THEN 'Paid' WHEN e.hold THEN 'Policy review'
 WHEN r.checker IS NULL OR l.reconciled IS NULL THEN 'Pending reconciliation'
 WHEN e.kind='Acquisition' AND e.amount>75000 AND EXISTS(
 SELECT 1 FROM earnings b LEFT JOIN ledger_review br ON br.entry=b.receipt
 WHERE b.kind='Acquisition' AND b.sales=e.sales AND b.period=e.period AND b.id<e.id AND br.checker IS NULL
 ) THEN 'Pending reconciliation' ELSE 'Ready to pay' END AS status
 FROM earnings e JOIN ledger l ON l.id=e.receipt JOIN invoices i ON i.id=l.invoice
 JOIN customers c ON c.id=e.customer JOIN users u ON u.id=e.sales
 LEFT JOIN ledger_review r ON r.entry=e.receipt
 WHERE (? IS NULL OR e.sales=?) AND (? IS NULL OR e.id=?) ORDER BY e.id DESC`,
    sales,
    sales,
    id,
    id,
  )
}
export function referral(db, u) {
  const code = randomBytes(20).toString('hex')
  db.run(
    'INSERT INTO referrals(sales,code) VALUES(?,?) ON CONFLICT(sales) DO UPDATE SET code=excluded.code',
    u.id,
    code,
  )
  audit(db, u.name, 'Replaced referral link', String(u.id))
  return { code }
}
export function referrer(db, code) {
  return check(
    db.one(
      `SELECT u.id,u.name,u.role FROM referrals r JOIN users u ON r.sales=u.id
 WHERE r.code=? AND u.enabled=1 AND u.role IN ('Sales','Partner')`,
      code,
    ),
    'Referral link unavailable',
    404,
  )
}
export function salesState(db, d) {
  const u = d.me
  const seller = ['Sales', 'Partner'].includes(u.role)
  const owner = u.role === 'Owner'
  if (seller || owner || u.role === 'Admin') {
    d.applications = db.all(
      `SELECT a.*,u.name AS rep,t.id AS ticket FROM applications a JOIN users u ON u.id=a.sales
 LEFT JOIN tickets t ON t.customer=a.customer AND t.kind='PSB' AND t.source='Registrasi'
 WHERE (? OR a.sales=?) ORDER BY a.decision='Pending' DESC,a.id DESC`,
      Number(!seller),
      u.id,
    )
  }
  if (seller) {
    d.referral = db.one('SELECT code FROM referrals WHERE sales=?', u.id)?.code
  }
  if (owner || u.role === 'Sales') {
    d.overdue = db.all(
      `SELECT i.id,i.customer,i.period,i.price,i.due,c.name,c.phone,i.followup,i.promised,
 CAST(julianday(?)-julianday(i.due) AS INTEGER) AS days
 FROM invoices i JOIN customers c ON c.id=i.customer LEFT JOIN ledger l ON l.invoice=i.id
 WHERE (? OR c.sales=?) AND i.due<? AND l.id IS NULL ORDER BY i.due`,
      d.day,
      Number(owner),
      u.id,
      d.day,
    )
  }
  if (seller || owner || u.role === 'Finance') {
    d.earnings = earnings(db, seller ? u.id : null)
    d.monthlyFee = monthlyFee
    d.held = db.all(
      `SELECT i.id AS invoice,c.name,c.id AS customer,i.period,a.sales,u.name AS rep,
 CASE WHEN i.due<? THEN 'Overdue' ELSE 'Awaiting payment' END AS status
 FROM applications a JOIN customers c ON a.customer=c.id JOIN users u ON u.id=a.sales JOIN invoices i ON i.customer=c.id
 LEFT JOIN ledger l ON l.invoice=i.id WHERE l.id IS NULL AND i.period>substr(c.start,1,7)
 AND i.period<=strftime('%Y-%m',c.start,'start of month','+12 months') AND (? OR a.sales=?) ORDER BY i.period DESC`,
      d.day,
      Number(!seller),
      u.id,
    )
  }
}
