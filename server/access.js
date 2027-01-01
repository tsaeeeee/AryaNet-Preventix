import { performance } from './performance.js'
import { salesState } from './sales.js'
import { check, localDate, now, audit, Problem, byId } from './core.js'

export const publicFields = 'id,name,email,role,enabled,customerRef,area,site'
export const actor = (u) => u.name + ' (#' + u.id + ')'
export function requireArea(db, u, id) {
  check(
    typeof id === 'string' &&
      db.one('SELECT 1 FROM customers WHERE id=? AND area=?', id, u.area),
    'This customer is outside your assigned area',
    403,
  )
}
export function requireTicket(db, u, id) {
  const allowed =
    u.role === 'NOCC'
      ? db.one(
          'SELECT 1 FROM tickets t JOIN customers c ON c.id=t.customer WHERE t.id=? AND c.area=?',
          id,
          u.area,
        )
      : db.one(
          'SELECT 1 FROM tickets WHERE id=? AND technician=? AND closed IS NULL',
          id,
          u.id,
        )
  check(allowed, 'This ticket is outside your assignment', 403)
}

// Select only the data authorized for this account. Never serialize a shared
// company-wide state and rely on navigation visibility to restrict access.
export function dashboard(db, me, period, routers) {
  const data = {
    me,
    period,
    day: localDate(),
    users: [],
    customers: [],
    invoices: [],
    ledger: [],
    tickets: [],
    metrics: [],
    reports: [],
    sales: [],
    notices: [],
    audit: [],
    routers: [],
    plans: [],
  }
  salesState(db, data)
  switch (me.role) {
    case 'Owner':
      financeOverview(db, data)
      data.performance = performance(db, me, period)
      data.users.push(
        ...db.all(
          "SELECT id,name,role,enabled FROM users WHERE role='Teknisi' ORDER BY name",
        ),
      )
      data.plans = db.all('SELECT * FROM plans ORDER BY enabled DESC,name')
      data.tickets = db.all(
        'SELECT * FROM tickets ORDER BY closed IS NULL DESC,created DESC',
      )
      data.metrics = db.all('SELECT * FROM metrics')
      data.reports = db.all(
        "SELECT * FROM reports WHERE strftime('%Y-%m',date,'+7 hours')=? ORDER BY date DESC",
        period,
      )
      data.notices.push(
        ...db.all(
          "SELECT * FROM notices WHERE target='Teknis' ORDER BY id DESC LIMIT 500",
        ),
      )
      data.notices.sort((a, b) => b.id - a.id)
      data.routers = routers()
      // Provider checkout actions are not part of a read-only invoice.
      for (const i of data.invoices) delete i.url
      break
    case 'Customer': {
      data.customers = db.all(
        'SELECT id,name,plan,price,state FROM customers WHERE id=?',
        me.customerRef,
      )
      data.invoices = db.all(
        `SELECT i.id,i.customer,i.period,i.due,i.name,i.plan,i.price,i.issued,
 l.id AS payment,l.date AS paidOn,l.via,CASE WHEN EXISTS(SELECT 1 FROM reversals WHERE original=l.id) THEN 'Refunded' WHEN l.id IS NOT NULL THEN 'Lunas'
 WHEN i.due<? THEN 'Terlambat' ELSE 'Outstanding' END AS status FROM invoices i
 LEFT JOIN ledger l ON l.invoice=i.id WHERE i.customer=? ORDER BY i.period DESC`,
        data.day,
        me.customerRef,
      )
      data.tickets = db.all(
        `SELECT id,kind,status,created,closed FROM tickets
 WHERE customer=? ORDER BY created DESC`,
        me.customerRef,
      )
      break
    }
    case 'Admin':
      data.users = db.all(
        'SELECT ' +
          publicFields +
          ' FROM users WHERE id NOT IN (SELECT uid FROM retired_demo_accounts) ORDER BY name',
      )
      data.customers = db.all(
        'SELECT id,name,area FROM customers ORDER BY name',
      )
      data.tickets = db.all(
        'SELECT id,customer,priority,technician,title,status,created,closed FROM tickets ORDER BY created DESC',
      )
      data.plans = db.all('SELECT * FROM plans ORDER BY enabled DESC,name')
      data.audit = db.all('SELECT * FROM audit ORDER BY id DESC LIMIT 500')
      break
    case 'Partner':
      data.plans = db.all(
        'SELECT id,name,price FROM plans WHERE enabled=1 ORDER BY name',
      )
      break
    case 'Sales':
      data.users = [{ id: me.id, name: me.name }]
      data.customers = db.all(
        'SELECT id,name,phone,address,area,plan,price,dueDay,state,commission,sales,created FROM customers WHERE sales=? ORDER BY id DESC',
        me.id,
      )
      data.sales = db.all(
        `SELECT c.customer,c.amount,c.receipt,c.payout,CASE WHEN r.checker IS NOT NULL AND NOT EXISTS(SELECT 1 FROM reversals WHERE original=l.id) THEN l.reconciled END AS reconciled FROM commissions c JOIN ledger l ON l.id=c.receipt LEFT JOIN ledger_review r ON r.entry=l.id WHERE c.sales=?`,
        me.id,
      )
      data.plans = db.all(
        'SELECT id,name,price FROM plans WHERE enabled=1 ORDER BY name',
      )
      break
    case 'Teknisi':
      data.users = [{ id: me.id, name: me.name, role: me.role, enabled: 1 }]
      data.customers = db.all(
        `SELECT id,name,phone,address,area,plan,state FROM customers WHERE id IN
 (SELECT customer FROM tickets WHERE technician=? AND closed IS NULL) ORDER BY id DESC`,
        me.id,
      )
      data.tickets = db.all(
        'SELECT * FROM tickets WHERE technician=? AND closed IS NULL ORDER BY created DESC',
        me.id,
      )
      data.metrics = db.all(
        'SELECT * FROM metrics WHERE customer IN (SELECT customer FROM tickets WHERE technician=? AND closed IS NULL)',
        me.id,
      )
      data.routers = visibleRouters(db, me, routers())
      break
    case 'NOCC':
      data.users = db.all(
        "SELECT id,name,role,enabled FROM users WHERE role='Teknisi' AND enabled=1 ORDER BY name",
      )
      data.customers = db.all(
        'SELECT id,name,area,pppoe,plan,state FROM customers WHERE area=? ORDER BY id DESC',
        me.area,
      )
      data.tickets = db.all(
        `SELECT t.* FROM tickets t JOIN customers c ON c.id=t.customer WHERE c.area=? ORDER BY t.closed IS NULL DESC,t.created DESC`,
        me.area,
      )
      data.metrics = db.all(
        'SELECT m.* FROM metrics m JOIN customers c ON m.customer=c.id WHERE c.area=?',
        me.area,
      )
      data.reports = db.all(
        `SELECT r.* FROM reports r JOIN customers c ON r.customer=c.id WHERE c.area=? AND substr(datetime(r.date,'+7 hours'),1,7)=? ORDER BY r.date DESC`,
        me.area,
        period,
      )
      data.notices = db.all(
        `SELECT n.* FROM notices n JOIN tickets t ON t.id=n.entity JOIN customers c ON c.id=t.customer WHERE n.target='Teknis' AND c.area=? ORDER BY n.id DESC LIMIT 500`,
        me.area,
      )
      data.routers = visibleRouters(db, me, routers())
      break
    case 'Finance':
      financeOverview(db, data)
      break
    default:
      throw new Problem('Role not allowed', 403)
  }
  return data
}

// Called inside the same transaction as the ledger entry. Replays never
// replace the original maker. Historical rows without an ID stay locked.
export function recorded(db, u, entry) {
  if (!entry.replayed)
    db.run('INSERT INTO ledger_review(entry,maker) VALUES(?,?)', entry.id, u.id)
  return entry
}
export function reconcile(db, u, id) {
  const review = check(
    db.one('SELECT * FROM ledger_review WHERE entry=?', id),
    'The original recorder has not been verified',
    409,
  )
  check(
    review.maker !== u.id,
    'Another Finance user must review this transaction',
    403,
  )
  check(
    db.run(
      'UPDATE ledger SET reconciled=? WHERE id=? AND reconciled IS NULL',
      now(),
      id,
    ).changes,
    'This transaction has already been reconciled',
    409,
  )
  db.run('UPDATE ledger_review SET checker=? WHERE entry=?', u.id, id)
  audit(db, actor(u), 'Reconciled transaction', id)
}
export function requireCheckedReceipt(db, customer) {
  const commission = check(
    db.one('SELECT receipt FROM commissions WHERE customer=?', customer),
  )
  check(
    !db.one('SELECT 1 FROM reversals WHERE original=?', commission.receipt),
    'Receipt refunded',
    409,
  )
  check(
    byId(db, 'ledger', commission.receipt).reconciled &&
      db.one(
        'SELECT 1 FROM ledger_review WHERE entry=? AND checker IS NOT NULL',
        commission.receipt,
      ),
    'Reconcile the payment first',
    409,
  )
}

function financeOverview(db, data) {
  const { period } = data
  data.users = db.all(
    "SELECT id,name,role,enabled FROM users WHERE role IN ('Sales','Partner') ORDER BY name",
  )
  data.customers = db.all('SELECT * FROM customers ORDER BY id DESC')
  data.invoices = db.all(
    `SELECT i.*, l.id AS payment,l.date AS paidOn,l.via,co.url,co.status AS checkout,
 CASE WHEN EXISTS(SELECT 1 FROM reversals WHERE original=l.id) THEN 'Refunded' WHEN l.id IS NOT NULL THEN 'Lunas' WHEN i.followup!='Outstanding' THEN i.followup WHEN i.due<? THEN 'Terlambat' ELSE 'Outstanding' END AS status
 FROM invoices i LEFT JOIN ledger l ON l.invoice=i.id LEFT JOIN checkout co ON co.invoice=i.id WHERE i.period=? ORDER BY i.id DESC`,
    data.day,
    period,
  )
  data.ledger = db.all(
    `SELECT l.*,i.customer,c.pppoe,coalesce(c.area,h.area) area,coalesce(c.name,h.source) name,rv.entry AS reversedBy,orig.category AS originalCategory,orig.amount AS originalAmount,r.maker,r.checker,u.name AS checkedBy
 FROM ledger l LEFT JOIN cash_imports h ON h.entry=l.id LEFT JOIN reversals rv ON rv.original=l.id LEFT JOIN reversals rev ON rev.entry=l.id LEFT JOIN ledger orig ON orig.id=rev.original LEFT JOIN invoices i ON i.id=l.invoice LEFT JOIN receipt_customers c ON c.receipt=l.id
 LEFT JOIN ledger_review r ON r.entry=l.id LEFT JOIN users u ON u.id=r.checker
 WHERE substr(l.date,1,7)=? ORDER BY l.date DESC,l.rowid DESC`,
    period,
  )
  data.sales = db.all(
    `SELECT c.*,CASE WHEN r.checker IS NOT NULL AND NOT EXISTS(SELECT 1 FROM reversals WHERE original=l.id) THEN l.reconciled END AS reconciled FROM commissions c JOIN ledger l ON l.id=c.receipt LEFT JOIN ledger_review r ON r.entry=l.id ORDER BY c.receipt DESC`,
  )
  data.notices = db.all(
    "SELECT * FROM notices WHERE target IN ('Pelanggan','Keuangan') ORDER BY id DESC LIMIT 500",
  )
}

// Only infer a technician's router site when an assigned service area has one
// unambiguous NOCC site. A second site or no mapping closes access.
export function visibleRouters(db, u, rows) {
  if (u.role === 'Owner') return rows
  if (u.role === 'NOCC')
    return u.site ? rows.filter((r) => r.site === u.site) : []
  if (u.role !== 'Teknisi') return []
  const sites = db.all(
    `SELECT min(n.site) AS site FROM users n JOIN customers c ON c.area=n.area
  JOIN tickets t ON t.customer=c.id WHERE n.enabled=1 AND n.role='NOCC' AND n.site IS NOT NULL
  AND t.technician=? AND t.closed IS NULL GROUP BY c.area HAVING count(DISTINCT n.site)=1`,
    u.id,
  )
  return rows.filter((row) => sites.some((s) => s.site === row.site))
}
