import { z } from 'zod'
import { check, localDate, audit } from './core.js'

const target = [0.9, 0.05, 0.95, 2, 0.95, 0.9],
  weight = [25, 30, 15, 10, 10, 10]
const ratio = (n, d) => (d ? n / d : null)
export function score(values) {
  let coverage = 0,
    total = 0
  for (const [i, v] of values.entries()) {
    if (v === null) continue
    coverage += weight[i]
    total +=
      weight[i] *
      (i === 1
        ? v <= target[i]
          ? 1
          : target[i] / v
        : Math.min(1, v / target[i]))
  }
  return {
    coverage,
    score: coverage >= 80 ? Math.round((1000 * total) / coverage) / 10 : null,
    values,
  }
}
export function attendance(db, u, b) {
  check(
    u.role === 'Finance' &&
      db.one('SELECT 1 FROM payroll_access WHERE uid=?', u.id),
    'Payroll access required',
    403,
  )
  const period = z
    .string()
    .regex(/^20\d\d-(0[1-9]|1[012])$/)
    .parse(b.period)
  const days = new Date(
    Date.UTC(+period.slice(0, 4), +period.slice(5), 0),
  ).getUTCDate()
  const day = z.number().int().min(0).max(days)
  const rows = z
    .array(z.tuple([z.number().int().positive(), day, day, day, day]))
    .min(1)
    .max(200)
    .parse(b.rows)
  const seen = new Set()
  for (const [id, scheduled, attended, leave, sick] of rows) {
    check(
      !seen.has(id) &&
        db.one("SELECT 1 FROM users WHERE id=? AND role='Teknisi'", id),
      'Duplicate or unknown technician ID',
      422,
    )
    seen.add(id)
    check(
      attended + leave + sick <= scheduled,
      'Attendance exceeds scheduled days',
      422,
    )
    db.run(
      'INSERT OR REPLACE INTO attendance VALUES(?,?,?,?,?,?)',
      id,
      period,
      scheduled,
      attended,
      leave,
      sick,
    )
  }
  audit(db, u.name + ' (#' + u.id + ')', 'Imported attendance', period)
  return { count: rows.length }
}
export function performance(db, u, period) {
  check(u.role === 'Owner', 'Access denied', 403)
  const staff = db.all(
    "SELECT id,name,role FROM users WHERE role IN ('Sales','Partner','Teknisi','Finance') AND id NOT IN (SELECT uid FROM retired_demo_accounts) ORDER BY role,name",
  )
  const tasks = db.all(
    `SELECT t.*,w.started,w.finished,w.port,w.material,w.optical,a.appointment,
 EXISTS(SELECT 1 FROM evidence WHERE job=t.id AND technician=t.technician) AS photo,
 EXISTS(SELECT 1 FROM tickets r WHERE r.customer=t.customer AND r.kind='GGN' AND r.id<>t.id
 AND julianday(r.created)>julianday(t.closed) AND julianday(r.created)<=julianday(t.closed)+30
 AND t.cause<>'' AND lower(trim(r.cause))=lower(trim(t.cause))) AS repeated
 FROM tickets t LEFT JOIN work w ON w.ticket=t.id LEFT JOIN applications a ON a.customer=t.customer
 WHERE strftime('%Y-%m',t.closed,'+7 hours')=?`,
    period,
  )
  return staff.map((person) => {
    const id = person.id
    if (person.role === 'Finance') {
      const stats = db.one(
        `SELECT count(*) AS total,count(r.checker) AS checked FROM ledger_review r JOIN ledger l ON l.id=r.entry WHERE r.maker=? AND substr(l.date,1,7)=?`,
        id,
        period,
      )
      return { ...person, ...stats }
    }
    if (person.role !== 'Teknisi') {
      const stats = db.one(
        `SELECT count(*) AS total,count(customer) AS approved,count(CASE WHEN decision='Rejected' THEN 1 END) AS rejected
    FROM applications WHERE sales=? AND strftime('%Y-%m',submitted,'+7 hours')=?`,
        id,
        period,
      )
      const { activated } = db.one(
        "SELECT count(*) activated FROM earnings WHERE sales=? AND period=? AND kind='Acquisition'",
        id,
        period,
      )
      return { ...person, ...stats, activated }
    }
    const activity = tasks.filter((t) => t.technician === id)
    const incidents = activity.filter((t) => t.kind === 'GGN')
    const installs = activity.filter(
      (t) => t.kind === 'PSB' && t.appointment && t.finished,
    )
    const jobs = db.all(
      `SELECT EXISTS(SELECT 1 FROM evidence e WHERE e.job=j.id AND e.technician=j.technician) AS photo FROM field_jobs j
   WHERE technician=? AND verified IS NOT NULL AND strftime('%Y-%m',finished,'+7 hours')=?`,
      id,
      period,
    )
    const hours = db.one(
      'SELECT * FROM attendance WHERE technician=? AND period=?',
      id,
      period,
    )
    const total = activity.length + jobs.length
    const complete =
      activity.filter(
        (t) => t.photo && t.material && t.optical && t.port && t.resolution,
      ).length + jobs.filter((j) => j.photo).length
    const timed = incidents.filter((t) => t.finished)
    const repeatable = incidents.filter(
      (t) => t.cause && Date.now() - Date.parse(t.closed) >= 30 * 86400000,
    )
    const values = [
      ratio(
        timed.filter(
          (t) => Date.parse(t.finished) - Date.parse(t.created) <= 86400000,
        ).length,
        timed.length,
      ),
      ratio(repeatable.filter((t) => t.repeated).length, repeatable.length),
      ratio(
        installs.filter((t) => localDate(t.finished) <= t.appointment).length,
        installs.length,
      ),
      ratio(total, hours?.attended),
      ratio(complete, total),
      hours
        ? ratio(hours.attended, hours.scheduled - hours.leave - hours.sick)
        : null,
    ]
    return {
      ...person,
      ...score(values),
      total,
      hours,
      provisional: repeatable.length < incidents.length,
    }
  })
}
