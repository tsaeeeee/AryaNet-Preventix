import { z } from 'zod'
import jpeg from 'jpeg-js'
import {
  check,
  audit,
  now,
  next,
  byId,
  line,
  optionalText,
  Problem,
} from './core.js'
import { actor, requireTicket } from './access.js'

const idTime = z.iso.datetime()
const cap = z.number().int().min(0).max(100000)
export const asset = z.object({
  name: line,
  kind: z.enum(['Server', 'OLT', 'ODC', 'ODP']),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  specification: line,
  status: line,
  ports: cap,
  used: cap,
  reserved: cap.default(0),
  damaged: cap.default(0),
  parent: optionalText,
  onu: optionalText,
  alarm: optionalText,
  sampled: idTime,
})
export function importMap(db, u, b) {
  const rows = z.array(asset).min(1).max(100).parse(b.assets)
  for (const a of rows) {
    check(
      a.used + a.reserved + a.damaged <= a.ports,
      'Capacity exceeded for ' + a.name,
      422,
    )
    check(
      Date.parse(a.sampled) <= Date.now() && a.name !== a.parent,
      'Check sample time and parent',
      422,
    )
    const prior = db.one(
      'SELECT sampled FROM network_assets WHERE area=? AND name=?',
      u.area,
      a.name,
    )
    check(
      !prior || Date.parse(prior.sampled) <= Date.parse(a.sampled),
      'Newer sample available',
      409,
    )
    db.run(
      'INSERT OR REPLACE INTO network_assets VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      u.area,
      a.name,
      a.kind,
      a.lat,
      a.lon,
      a.specification,
      a.status,
      a.ports,
      a.used,
      a.reserved,
      a.damaged,
      a.parent,
      a.onu,
      a.alarm,
      a.sampled,
    )
  }
  audit(db, actor(u), 'Imported network snapshot', u.area)
  return { count: rows.length }
}
function scope(db, u, id, write = false) {
  const field = id.startsWith('JOB-')
  const t = byId(db, field ? 'field_jobs' : 'tickets', id)
  if (!write && u.role === 'Owner') return t
  if (field)
    check(
      (u.role === 'NOCC' && u.area === t.area) ||
        (u.role === 'Teknisi' && t.technician === u.id),
      'Access denied',
      403,
    )
  else {
    check(['NOCC', 'Teknisi'].includes(u.role), 'Access denied', 403)
    requireTicket(db, u, id)
  }
  if (write)
    check(
      u.role === 'Teknisi' &&
        !t.verified &&
        !t.closed &&
        t.status !== 'Verifikasi',
      'Work is locked',
      409,
    )
  return t
}
export function fieldRoutes(app, post, db) {
  post('network', ['NOCC'], (u, b) => importMap(db, u, b))
  post('work/:id/start', ['Teknisi'], (u, b, id) => {
    scope(db, u, id, true)
    const at = now()
    check(
      !db.one(
        'SELECT 1 FROM work WHERE ticket=? AND technician=? AND started IS NOT NULL',
        id,
        u.id,
      ),
      'Work has already started',
      409,
    )
    db.run(
      'INSERT OR REPLACE INTO work(ticket,technician,started) VALUES(?,?,?)',
      id,
      u.id,
      at,
    )
    audit(db, actor(u), 'Started work', id)
    return { started: at }
  })
  post('field', ['Teknisi'], (u, b) => {
    const p = z
      .object({
        category: line,
        location: line,
        area: line,
        details: z.string().trim().min(1).max(2000),
        started: idTime,
        finished: idTime,
      })
      .parse(b)
    check(
      Date.parse(p.finished) > Date.parse(p.started) &&
        Date.parse(p.finished) <= Date.now(),
      'Check start and finish times',
      422,
    )
    check(
      db.one(
        "SELECT 1 FROM users WHERE role='NOCC' AND enabled=1 AND area=?",
        p.area,
      ),
      'No review team in this area',
      422,
    )
    const id = next(db, 'JOB', 6)
    db.run(
      'INSERT INTO field_jobs(id,technician,category,location,area,details,started,finished) VALUES(?,?,?,?,?,?,?,?)',
      id,
      u.id,
      p.category,
      p.location,
      p.area,
      p.details,
      p.started,
      p.finished,
    )
    audit(db, actor(u), 'Submitted field work', id)
    return { id }
  })
  post('field/:id/verify', ['NOCC'], (u, b, id) => {
    scope(db, u, id)
    check(
      db.run(
        'UPDATE field_jobs SET reviewer=?,verified=? WHERE id=? AND verified IS NULL',
        u.id,
        now(),
        id,
      ).changes,
      'Already verified',
      409,
    )
    audit(db, actor(u), 'Verified field work', id)
  })
  post('photos/:id', ['Teknisi'], (u, b, id) => {
    scope(db, u, id, true)
    check(
      db.one(
        'SELECT count(*) n FROM evidence WHERE job=? AND technician=?',
        id,
        u.id,
      ).n < 4,
      'Maximum four photos per job',
      409,
    )
    const content = cleanPhoto(b.photo)
    const photo = db.run(
      'INSERT INTO evidence(job,technician,content,created) VALUES(?,?,?,?)',
      id,
      u.id,
      content,
      now(),
    ).lastInsertRowid
    audit(db, actor(u), 'Attached job photo', id)
    return { photo }
  })
  app.get('/api/photos/:id', (req, res) => {
    const photo = check(
      db.one('SELECT job,technician FROM evidence WHERE id=?', req.params.id),
    )
    const t = scope(db, req.user, photo.job)
    check(t.technician === photo.technician, 'Access denied', 403)
    res
      .type('jpg')
      .send(
        Buffer.from(
          db.one('SELECT content FROM evidence WHERE id=?', req.params.id)
            .content,
        ),
      )
  })
}
export function fieldState(db, d) {
  const u = d.me,
    tech = u.role === 'Teknisi'
  const owner = u.role === 'Owner'
  if (!tech && !owner && u.role !== 'NOCC') return
  d.jobs = db.all(
    `SELECT j.*,u.name FROM field_jobs j JOIN users u ON j.technician=u.id WHERE ${owner ? '?=1' : tech ? 'technician=?' : 'j.area=?'} AND (verified IS NULL OR strftime('%Y-%m',finished,'+7 hours')=?) ORDER BY finished DESC`,
    owner ? 1 : tech ? u.id : u.area,
    d.period,
  )
  if (tech)
    d.areas = db
      .all(
        "SELECT DISTINCT area FROM users WHERE role='NOCC' AND enabled=1 ORDER BY area",
      )
      .map((a) => a.area)
  const work = new Map(db.all('SELECT * FROM work').map((w) => [w.ticket, w]))
  const photos = new Map()
  for (const p of db.all('SELECT id,job,technician FROM evidence')) {
    const key = p.job + '/' + p.technician
    if (!photos.has(key)) photos.set(key, [])
    photos.get(key).push(p.id)
  }
  for (const t of [...d.tickets, ...d.jobs]) {
    const w = work.get(t.id)
    if (w && w.technician === t.technician) Object.assign(t, w)
    t.photos = photos.get(t.id + '/' + t.technician) || []
  }
  d.assets = db.all(
    `SELECT *,ports-used-damaged-reserved AS available FROM network_assets WHERE ${owner ? '?=1' : tech ? 'area IN (SELECT c.area FROM tickets t JOIN customers c ON c.id=t.customer WHERE t.technician=? AND t.closed IS NULL)' : 'area=?'} ORDER BY area,kind,name`,
    owner ? 1 : tech ? u.id : u.area,
  )
}

export function cleanPhoto(photo) {
  const input = z
    .string()
    .max(750000)
    .regex(/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/)
    .parse(photo)
  let content
  try {
    const decoded = jpeg.decode(Buffer.from(input.split(',')[1], 'base64'), {
      maxResolutionInMP: 1.3,
      maxMemoryUsageInMB: 32,
      tolerantDecoding: false,
    })
    content = jpeg.encode(
      { width: decoded.width, height: decoded.height, data: decoded.data },
      76,
    ).data
  } catch {
    throw new Problem('Choose a valid JPEG photo up to 1.3 megapixels', 422)
  }
  return content
}
