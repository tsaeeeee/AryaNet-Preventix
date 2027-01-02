import { z } from 'zod'
import { check, now, byId, line, localDate, audit, next } from './core.js'
import { actor } from './access.js'
import { importCash } from './imports.js'
import { profit } from './profit.js'
const period = z.string().regex(/^20\d\d-(0[1-9]|1[012])$/)
function reversible(db, id) {
  const row = byId(db, 'ledger', id)
  check(
    !db.one(
      `SELECT 1 FROM reversals WHERE original=?1 OR entry=?1
 UNION ALL SELECT 1 FROM payroll WHERE entry=?1
 UNION ALL SELECT 1 FROM bill_payments WHERE entry=?1
 UNION ALL SELECT 1 FROM commissions WHERE payout=?1 OR (receipt=?1 AND payout IS NOT NULL)
 UNION ALL SELECT 1 FROM earnings WHERE payout=?1 OR (receipt=?1 AND payout IS NOT NULL)`,
      { '?1': id },
    ),
    'Already reversed or linked to payroll, bills or paid commissions',
    409,
  )
  return row
}
function eligible(db, action, target) {
  if (action === 'Reverse') return reversible(db, target)
  period.parse(target)
  const closed = db.one('SELECT 1 FROM closed_months WHERE period=?', target)
  check(
    action === 'Close' ? !closed && target < localDate().slice(0, 7) : closed,
    'Close a past month or reopen a closed month',
    409,
  )
  if (action === 'Close') {
    check(
      !db.one(
        'SELECT 1 FROM ledger WHERE substr(date,1,7)=? AND reconciled IS NULL',
        target,
      ),
      'Reconcile all entries before closing',
      409,
    )
    check(
      !db.one(
        'SELECT 1 FROM approvals a JOIN ledger l ON l.id=a.target WHERE a.decision IS NULL AND substr(l.date,1,7)=?',
        target,
      ),
      'Resolve pending reversals first',
      409,
    )
  }
}
export function requestChange(db, u, b) {
  const { action, target, reason } = z
    .object({
      action: z.enum(['Reverse', 'Close', 'Reopen']),
      target: line,
      reason: line,
    })
    .parse(b)
  eligible(db, action, target)
  if (action === 'Reverse') {
    const original = db.one(
      'SELECT maker FROM ledger_review WHERE entry=?',
      target,
    )
    check(
      !original ||
        original.maker === u.id ||
        db.one(
          "SELECT 1 FROM users WHERE role='Finance' AND enabled AND id NOT IN (?,?)",
          original.maker,
          u.id,
        ),
      'Ask the original recorder to submit this request so another officer can approve it',
      409,
    )
  }
  const id = next(db, 'REQ')
  db.run(
    'INSERT INTO approvals(id,action,target,reason,maker,created) VALUES(?,?,?,?,?,?)',
    id,
    action,
    target,
    reason,
    u.id,
    now(),
  )
  audit(db, actor(u), 'Requested ' + action + ' · ' + id, target)
  return { id }
}
export function decide(db, u, id, b) {
  const a = byId(db, 'approvals', id)
  check(!a.decision, 'Already reviewed', 409)
  check(a.maker !== u.id, 'Another Finance officer must decide', 403)
  const decision = z.enum(['Approved', 'Rejected']).parse(b.decision)
  let result = null
  if (decision === 'Approved') {
    const row = eligible(db, a.action, a.target)
    if (a.action === 'Reverse') {
      check(
        !db.one(
          'SELECT 1 FROM ledger_review WHERE entry=? AND maker=?',
          row.id,
          u.id,
        ),
        'Original recorder cannot approve the reversal',
        403,
      )
      result = next(db, 'REV')
      db.run(
        'INSERT INTO ledger(id,date,via,account,amount,category,reference,verifiedBy,reconciled) VALUES(?,?,?,?,?,?,?,?,?)',
        result,
        localDate(),
        row.via,
        row.account,
        -row.amount,
        'Reversal ' + row.id,
        'REV/' + id,
        actor(u),
        now(),
      )
      db.run('INSERT INTO ledger_review VALUES(?,?,?)', result, a.maker, u.id)
      db.run('INSERT INTO reversals VALUES(?,?,?)', row.id, result, id)
      db.run('UPDATE earnings SET hold=1 WHERE receipt=?', row.id)
      db.run('UPDATE notices SET archived=1 WHERE entity=?', row.id)
    } else if (a.action === 'Close')
      db.run('INSERT INTO closed_months VALUES(?,?)', a.target, id)
    else db.run('DELETE FROM closed_months WHERE period=?', a.target)
  }
  db.run(
    'UPDATE approvals SET decision=?,checker=?,decided=?,result=? WHERE id=?',
    decision,
    u.id,
    now(),
    result,
    id,
  )
  audit(db, actor(u), decision + ' ' + a.action + ' · ' + id, a.target)
  return { id, result }
}
export function bookRoutes(post, db) {
  const roles = ['Finance']
  post('cash-import', roles, (u, b) => importCash(db, u, b))
  post('approvals', roles, (u, b) => requestChange(db, u, b))
  post('approvals/:id', roles, (u, b, id) => decide(db, u, id, b))
}
export function bookState(db, d) {
  if (!['Finance', 'Owner'].includes(d.me.role)) return
  d.closed = !!db.one('SELECT 1 FROM closed_months WHERE period=?', d.period)
  d.approvals = db.all(
    `SELECT a.*,m.name AS requester,c.name AS reviewer,l.amount,l.reference,l.date FROM approvals a JOIN users m ON m.id=a.maker LEFT JOIN users c ON c.id=a.checker LEFT JOIN ledger l ON l.id=a.target WHERE a.decision IS NULL OR a.target=? OR substr(l.date,1,7)=? OR strftime('%Y-%m',a.decided,'+7 hours')=? ORDER BY a.created DESC`,
    d.period,
    d.period,
    d.period,
  )
  d.profit = profit(d.ledger)
}
