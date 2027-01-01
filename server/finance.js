import { z } from 'zod'
import {
  check,
  line,
  money,
  date,
  byId,
  audit,
  next,
  localDate,
  rupiah,
  now,
} from './core.js'
import { recorded, actor } from './access.js'
import { manualPay, cashEntry } from './billing.js'
import { makePdf } from './portal.js'

const period = z.string().regex(/^20\d\d-(0[1-9]|1[012])$/)
const component = z.number().int().min(0).max(10000000000)
const allowed = (db, u) =>
  u.role === 'Finance' &&
  !!db.one('SELECT 1 FROM payroll_access WHERE uid=?', u.id)
function payrollAccess(db, u) {
  check(allowed(db, u), 'Payroll access required', 403)
}
const payment = (db, u, b, category, amount) =>
  recorded(
    db,
    u,
    cashEntry(db, actor(u), { ...b, category, amount, direction: 'Keluar' }),
  )
export function allocate(db, u, b) {
  const ids = [
    b.invoice,
    ...z
      .array(line)
      .max(11)
      .parse(b.additional || []),
  ]
  if (ids.length === 1) return recorded(db, u, manualPay(db, actor(u), b))
  const rows = ids.map((i) => byId(db, 'invoices', line.parse(i)))
  check(
    new Set(ids).size === ids.length &&
      rows.every((i) => i.customer === rows[0].customer),
    'Choose separate invoices for one service',
    422,
  )
  check(
    rows.reduce((n, i) => n + i.price, 0) === b.amount,
    'The transfer must match the selected invoices',
    422,
  )
  const reference = line.max(85).parse(b.reference)
  // A batch is atomic. A previously recorded reference cannot be extended.
  check(
    !db.one('SELECT 1 FROM ledger WHERE reference=?', reference),
    'Reference already posted',
    409,
  )
  const allocations = rows.map((i, n) =>
    recorded(
      db,
      u,
      manualPay(db, actor(u), {
        ...b,
        invoice: i.id,
        amount: i.price,
        reference: n ? reference + '/' + i.id : reference,
      }),
    ),
  )
  check(
    allocations.every((a) => !a.replayed),
    'An allocation already exists',
    409,
  )
  return { id: allocations[0].id, allocations }
}
export function financeRoutes(app, post, db, demo, readOnly) {
  const roles = ['Finance']
  post('bills', roles, (u, b) => {
    const p = z
      .object({
        name: line.max(90),
        amount: money,
        dueDay: z.number().int().min(1).max(31),
        period,
      })
      .parse(b)
    const id = next(db, 'BILL')
    db.run(
      'INSERT INTO obligations VALUES(?,?,?,?,?)',
      id,
      p.name,
      p.amount,
      p.dueDay,
      p.period,
    )
    audit(db, actor(u), 'Created monthly obligation', id)
    return { id }
  })
  post('bills/:id', roles, (u, b, id) => {
    const row = byId(db, 'obligations', id),
      month = period.parse(b.period)
    check(
      month >= row.firstMonth && month <= localDate().slice(0, 7),
      'Check the billing month',
      422,
    )
    check(
      !db.one(
        'SELECT 1 FROM bill_payments WHERE bill=? AND period=?',
        id,
        month,
      ),
      'Bill already paid',
      409,
    )
    const out = payment(db, u, b, row.name + ' ' + month, row.amount)
    db.run('INSERT INTO bill_payments VALUES(?,?,?)', id, month, out.id)
    return out
  })
  post('transfers', roles, (u, b) => {
    const p = z
      .object({
        date,
        origin: line,
        destination: line,
        amount: money,
        reference: line,
      })
      .parse(b)
    check(
      p.date <= localDate() &&
        p.origin.toLowerCase() !== p.destination.toLowerCase(),
      'Check the movement date and accounts',
      422,
    )
    check(
      !db.one('SELECT 1 FROM ledger WHERE reference=?', p.reference),
      'Reference already posted',
      409,
    )
    const id = next(db, 'MOVE')
    db.run(
      'INSERT INTO transfers VALUES(?,?,?,?,?,?,?)',
      id,
      p.reference,
      p.date,
      p.amount,
      p.origin,
      p.destination,
      u.id,
    )
    audit(db, actor(u), 'Moved funds between accounts', id)
    return { id }
  })
  const slipInput = z.object({
    employee: line.max(40),
    name: line.max(80),
    position: line.max(80),
    period,
    base: component,
    allowance: component,
    extra: component,
    deduction: component,
    note: z.string().trim().max(120).default(''),
  })
  function current(id, b) {
    const row = byId(db, 'payroll', id)
    const version = db.one(
      'SELECT COUNT(*) n FROM slip_history WHERE slip=?',
      id,
    ).n
    check(
      (b.version ?? 0) === version &&
        !db.one('SELECT 1 FROM void_slips WHERE slip=?', id),
      'Slip changed or cancelled. Refresh first.',
      409,
    )
    return row
  }
  post('payroll/:id/change', roles, (u, b, id) => {
    payrollAccess(db, u)
    const { pdf, ...row } = current(id, b)
    check(!row.entry, 'Paid slips require a separate payroll adjustment', 409)
    const reason = line.parse(b.reason)
    const action = z.enum(['Revise', 'Cancel']).parse(b.action)
    db.run(
      'INSERT INTO slip_history VALUES(?,?,?,?,?,?,?,?)',
      id,
      (b.version ?? 0) + 1,
      JSON.stringify(row),
      pdf,
      reason,
      u.id,
      now(),
      action,
    )
    if (action === 'Cancel') {
      db.run('UPDATE payroll SET pdf=NULL,checker=NULL WHERE id=?', id)
      db.run('INSERT INTO void_slips VALUES(?)', id)
    } else {
      const p = slipInput.parse({
        ...b,
        employee: row.employee,
        period: row.period,
      })
      const net = p.base + p.allowance + p.extra - p.deduction
      check(net > 0, 'Check net pay', 422)
      db.run(
        'UPDATE payroll SET name=?,position=?,base=?,allowance=?,extra=?,deduction=?,net=?,note=?,maker=?,checker=NULL,pdf=NULL WHERE id=?',
        p.name,
        p.position,
        p.base,
        p.allowance,
        p.extra,
        p.deduction,
        net,
        p.note,
        u.id,
        id,
      )
    }
    audit(db, actor(u), action + ' payslip', id)
    return { id }
  })
  post('payroll', roles, (u, b) => {
    payrollAccess(db, u)
    const p = slipInput.parse(b)
    const id = next(db, 'SLIP'),
      net = p.base + p.allowance + p.extra - p.deduction
    check(net > 0, 'Check net pay', 422)
    db.run(
      'INSERT INTO payroll(id,employee,name,position,period,base,allowance,extra,deduction,net,note,maker) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      id,
      p.employee,
      p.name,
      p.position,
      p.period,
      p.base,
      p.allowance,
      p.extra,
      p.deduction,
      net,
      p.note,
      u.id,
    )
    audit(db, actor(u), 'Prepared payslip', id)
    return { id }
  })
  post('payroll/:id/approve', roles, (u, b, id) => {
    payrollAccess(db, u)
    const row = current(id, b)
    check(row.maker !== u.id, 'Another payroll officer must approve', 403)
    check(!row.checker, 'Already approved', 409)
    db.run('UPDATE payroll SET checker=? WHERE id=?', u.id, id)
    audit(db, actor(u), 'Approved payslip', id)
  })
  post('payroll/:id/pay', roles, (u, b, id) => {
    payrollAccess(db, u)
    const row = current(id, b)
    check(row.checker && !row.entry, 'Payslip is not ready for payment', 409)
    const out = payment(db, u, b, 'Payroll ' + row.period + ' ' + id, row.net)
    db.run('UPDATE payroll SET entry=? WHERE id=?', out.id, id)
    return out
  })
  app.get('/api/payroll/:id/pdf', async (req, res) => {
    const u = req.user
    if (u.role !== 'Owner') payrollAccess(db, u)
    const r = byId(db, 'payroll', req.params.id)
    check(r.checker, 'Approve the payslip first', 409)
    const version = db.one(
      'SELECT COUNT(*) n FROM slip_history WHERE slip=?',
      r.id,
    ).n
    const content =
      r.pdf ||
      (await makePdf(
        'Payslip ' + r.id + ' v' + (version + 1),
        [
          ['Period', r.period],
          ['Employee ID', r.employee],
          ['Name', r.name],
          ['Position', r.position],
          ['Base pay', rupiah(r.base)],
          ['Allowances', rupiah(r.allowance)],
          ['Overtime / bonus', rupiah(r.extra)],
          ['Deductions', rupiah(r.deduction)],
          ['Net pay', rupiah(r.net)],
          ['Note', r.note],
        ],
        demo,
      ))
    current(r.id, { version })
    if (
      !r.pdf &&
      !readOnly &&
      u.role !== 'Owner' &&
      !db.one('SELECT 1 FROM closed_months WHERE period=?', r.period)
    )
      db.run(
        'UPDATE payroll SET pdf=? WHERE id=? AND pdf IS NULL',
        content,
        r.id,
      )
    audit(db, actor(u), 'Downloaded payslip', r.id)
    res.attachment(r.id + '.pdf').send(Buffer.from(content))
  })
}
export function financeState(db, d) {
  const owner = d.me.role === 'Owner'
  if (!owner && d.me.role !== 'Finance') return
  d.openInvoices = db.all(
    'SELECT i.id,i.price,i.customer,i.period FROM invoices i LEFT JOIN ledger l ON l.invoice=i.id WHERE l.id IS NULL ORDER BY i.period',
  )
  d.bills = db.all(
    `SELECT b.*,p.entry, min(? || '-' || printf('%02d',b.dueDay),date(?||'-01','+1 month','-1 day')) AS due
 FROM obligations b LEFT JOIN bill_payments p ON b.id=p.bill AND p.period=? WHERE b.firstMonth<=? ORDER BY due`,
    d.period,
    d.period,
    d.period,
    d.period,
  )
  d.transfers = db.all(
    'SELECT t.*,u.name FROM transfers t JOIN users u ON t.maker=u.id WHERE substr(t.date,1,7)=? ORDER BY t.date DESC',
    d.period,
  )
  d.balances = db.all(
    `WITH amounts AS (
 SELECT account AS name,date,amount FROM ledger WHERE via='Cash'
 UNION ALL SELECT origin,date,-amount FROM transfers UNION ALL SELECT destination,date,amount FROM transfers)
 SELECT name, SUM(CASE WHEN substr(date,1,7)<? THEN amount ELSE 0 END) AS opening,
 SUM(CASE WHEN substr(date,1,7)=? AND amount>0 THEN amount ELSE 0 END) AS incoming,
 SUM(CASE WHEN substr(date,1,7)=? AND amount<0 THEN -amount ELSE 0 END) AS outgoing,
 SUM(amount) AS balance FROM amounts WHERE substr(date,1,7)<=? GROUP BY name COLLATE NOCASE ORDER BY name`,
    d.period,
    d.period,
    d.period,
    d.period,
  )
  if (owner || allowed(db, d.me))
    d.attendance = db.all(
      `SELECT u.id,u.name,a.scheduled,a.attended,a.leave,a.sick FROM users u
    LEFT JOIN attendance a ON a.technician=u.id AND a.period=? WHERE u.role='Teknisi' ORDER BY u.name`,
      d.period,
    )
  if (owner || allowed(db, d.me))
    d.payroll = db.all(
      'SELECT id,employee,name,position,period,base,allowance,extra,deduction,net,note,maker,checker,entry,EXISTS(SELECT 1 FROM void_slips WHERE slip=payroll.id) cancelled,(SELECT COUNT(*) FROM slip_history WHERE slip=payroll.id) version FROM payroll WHERE period=? ORDER BY employee',
      d.period,
    )

  if (d.payroll)
    d.slipHistory = db
      .all(
        'SELECT h.slip,h.version,h.created,h.editor,h.action,h.reason,h.snapshot FROM slip_history h JOIN payroll p ON p.id=h.slip WHERE p.period=? ORDER BY h.version DESC',
        d.period,
      )
      .map((h) => ({ ...h, snapshot: JSON.parse(h.snapshot) }))
}
