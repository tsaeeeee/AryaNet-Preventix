import { z } from 'zod'
import { line, check, now, next, audit, localDate } from './core.js'
import { actor } from './access.js'
const normalize = (v) =>
  (v || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')
const phone = (v) => v.replace(/^(?:\+?62)/, '0')
export function checkCustomer(db, user, c, id, reason) {
  const addr = normalize(c.address),
    name = normalize(c.name)
  const matches = []
  for (const x of db.all(
    'SELECT id,phone,name,address,area,pppoe,plan FROM customers WHERE id<>?',
    id || '',
  )) {
    const samePhone = phone(x.phone) === phone(c.phone)
    const samePlace =
      normalize(c.area) === normalize(x.area) && normalize(x.address) === addr
    const sameName = normalize(x.name) === name
    const sameService =
      !!c.pppoe && x.pppoe?.toLowerCase() === c.pppoe.toLowerCase()
    check(
      !sameService && !(samePhone && samePlace && (addr || sameName)),
      'Duplicate service · ' + x.id + '. Review the existing record instead.',
      409,
    )
    if (
      samePhone ||
      (samePlace && addr) ||
      (sameName && normalize(c.area) === normalize(x.area) && c.plan === x.plan)
    )
      matches.push(x.id)
  }
  if (matches.length) {
    const ids = matches.slice(0, 4).join(', ')
    check(
      line.min(5).safeParse(reason).success,
      'Possible match · ' +
        ids +
        '. Verify the service and enter a review reason.',
      409,
    )
    audit(
      db,
      actor(user),
      'Reviewed possible duplicate · ' + reason.trim(),
      ids,
    )
  }
}
export function maintenance(db, post) {
  post('maintenance', ['NOCC'], (u, b) => {
    const { starts, ends, reason, customer } = z
      .object({
        starts: z.iso.datetime(),
        ends: z.iso.datetime(),
        reason: line,
        customer: line.nullish(),
      })
      .parse(b)
    const start = new Date(starts).toISOString(),
      end = new Date(ends).toISOString()
    check(
      start < end && end > now(),
      'Choose a valid window with a future end',
      422,
    )
    if (customer)
      check(
        db.one(
          'SELECT 1 FROM customers WHERE id=? AND area=?',
          customer,
          u.area,
        ),
        'Outside service area',
        403,
      )
    const id = next(db, 'MW')
    db.run(
      'INSERT INTO maintenance_windows VALUES(?,?,?,?,?,?,?,NULL)',
      id,
      u.area,
      customer || null,
      start,
      end,
      reason,
      u.id,
    )
    audit(db, actor(u), 'Scheduled maintenance', id)
    return { id }
  })
  post('maintenance/:id/cancel', ['NOCC'], (u, b, id) => {
    check(
      db.run(
        'UPDATE maintenance_windows SET cancelled=? WHERE id=? AND area=? AND ends>? AND cancelled IS NULL',
        now(),
        id,
        u.area,
        now(),
      ).changes,
      'Window unavailable',
      409,
    )
    audit(db, actor(u), 'Cancelled maintenance', id)
  })
}
export function maintenanceState(db, d) {
  const owner = d.me.role === 'Owner'
  if (!owner && d.me.role !== 'NOCC') return
  d.windows = db.all(
    'SELECT * FROM maintenance_windows WHERE (? OR area=?) AND (ends>=? OR substr(starts,1,7)=?) ORDER BY starts',
    +owner,
    d.me.area || '',
    now(),
    d.period,
  )
  const customers = new Map(d.customers.map((c) => [c.id, c]))
  for (const m of d.metrics) {
    const c = customers.get(m.customer)
    if (
      c &&
      d.windows.some(
        (w) =>
          w.area === c.area &&
          (!w.customer || w.customer === c.id) &&
          !w.cancelled &&
          w.starts <= now() &&
          now() < w.ends,
      )
    )
      m.maintenance = 1
  }
}
