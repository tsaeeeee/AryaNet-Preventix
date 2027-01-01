import { checkCustomer } from './controls.js'
import { labelFor } from './labels.js'
import { z } from 'zod'
import {
  now,
  next,
  line,
  check,
  localDate,
  byId,
  money,
  audit,
  notice,
  optionalText,
} from './core.js'
import { recordService } from './telemetry.js'
import { issue } from './billing.js'

const subscriber = z.object({
  name: line,
  phone: z
    .string()
    .trim()
    .regex(/^(?:\+?62|0)8\d{7,12}$/),
  area: line,
  address: optionalText,
  plan: line,
  price: money,
  dueDay: z.number().int().min(1).max(31),
  pppoe: z
    .string()
    .trim()
    .max(96)
    .regex(/^[\w@.+-]*$/)
    .default(''),
  sales: z.number().int().positive().nullable().default(null),
  commission: z.number().int().min(0).max(1000000000).default(0),
  state: z.enum(['Aktif', 'Pemasangan', 'Suspend', 'Nonaktif']),
})
export function submitApplication(db, user, input, source = 'Direct') {
  check(['Sales', 'Partner'].includes(user.role), 'Access denied', 403)
  const planId = z.number().int().positive().parse(input.planId)
  const plan = check(
    db.one('SELECT name,price FROM plans WHERE id=? AND enabled=1', planId),
    'This plan is inactive',
    422,
  )
  const c = subscriber.parse({
    ...input,
    price: plan.price,
    plan: plan.name,
    sales: user.id,
    pppoe: '',
    commission: 0,
    state: 'Pemasangan',
  })
  const id = next(db, 'APP', 6)
  db.run(
    'INSERT INTO applications(id,sales,source,name,phone,area,address,planId,plan,price,dueDay,submitted) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    id,
    user.id,
    source,
    c.name,
    c.phone.replace(/^(?:[+]62|62)/, '0'),
    c.area,
    c.address,
    planId,
    c.plan,
    c.price,
    c.dueDay,
    now(),
  )
  audit(
    db,
    source === 'Referral' ? 'Referral' : user.name,
    'Submitted application',
    id,
  )
  return { id }
}
export function review(db, user, id, input) {
  check(user.role === 'Admin', 'Access denied', 403)
  const a = byId(db, 'applications', id)
  check(
    a.decision === 'Pending',
    'This application has already been reviewed',
    409,
  )
  const { decision, reason, appointment } = z
    .object({
      decision: z.enum(['Approved', 'Rejected']),
      reason: line,
      appointment: z.iso.date().optional(),
    })
    .parse(input)
  let customer = null
  if (decision === 'Approved') {
    check(
      appointment && appointment >= localDate(),
      'Select an installation date from today onwards',
      422,
    )
    check(
      db.one(
        'SELECT 1 FROM plans WHERE id=? AND enabled=1 AND name=? AND price=?',
        a.planId,
        a.plan,
        a.price,
      ),
      'This plan has changed. Request a new application.',
      409,
    )
    customer = register(
      db,
      user,
      {
        ...a,
        matchReason: input.matchReason,
        commission: 0,
        state: 'Pemasangan',
      },
      null,
      localDate(),
    ).id
  }
  db.run(
    'UPDATE applications SET decision=?,reviewer=?,reviewed=?,reason=?,customer=?,appointment=? WHERE id=?',
    decision,
    user.id,
    now(),
    reason,
    customer,
    customer ? appointment : null,
    id,
  )
  audit(db, user.name, decision + ' application', id)
  return { id, customer }
}
export function saveCustomer(db, user, input, id = null, day = localDate()) {
  if (!id && ['Sales', 'Partner'].includes(user.role))
    return submitApplication(db, user, input)
  check(user.role === 'Finance', 'Access denied', 403)
  if (id && db.one('SELECT id FROM applications WHERE customer=?', id)) {
    const old = byId(db, 'customers', id)
    check(
      input.sales === old.sales && !input.commission,
      'Approved sales attribution is locked',
      409,
    )
  }
  if (!id && input.sales && input.state === 'Pemasangan') {
    const rep = check(
      db.one(
        "SELECT id,role FROM users WHERE id=? AND role IN ('Sales','Partner') AND enabled=1",
        input.sales,
      ),
      'Sales rep unavailable',
      422,
    )
    const plan = check(
      db.one(
        'SELECT id FROM plans WHERE name=? AND price=? AND enabled=1',
        input.plan,
        input.price,
      ),
      'Select an active catalog plan for a sales application',
      422,
    )
    return submitApplication(
      db,
      { ...rep, name: user.name },
      { ...input, planId: plan.id },
      'Finance',
    )
  }
  return register(db, user, input, id, day)
}
function register(db, user, input, id, day) {
  const old = id ? byId(db, 'customers', id) : null
  const c = subscriber.parse(input)
  if (c.sales)
    check(
      db.one(
        "SELECT 1 FROM users WHERE id=? AND role IN ('Sales','Partner') AND enabled=1",
        c.sales,
      ),
      'Sales rep unavailable',
      422,
    )
  if (c.commission) check(c.sales, 'Select a sales rep first', 422)
  if (old) {
    check(
      input.revision === old.revision,
      'This record has changed. Refresh the page.',
      409,
    )
    check(
      (old.state === 'Pemasangan') === (c.state === 'Pemasangan'),
      'Complete the installation ticket to activate service',
      409,
    )
    check(
      (old.sales === c.sales && old.commission === c.commission) ||
        !db.one(
          'SELECT 1 FROM ledger l JOIN invoices i ON i.id=l.invoice WHERE i.customer=?',
          id,
        ),
      'The sales rep and commission are locked after the first payment',
      409,
    )
  } else
    check(
      ['Aktif', 'Pemasangan'].includes(c.state),
      'Invalid initial service status',
      422,
    )
  if (
    !old ||
    ['name', 'phone', 'address', 'area', 'pppoe', 'plan'].some(
      (k) => (old[k] || '') !== (c[k] || ''),
    )
  )
    checkCustomer(db, user, c, id, input.matchReason)
  const fields = [
    c.name,
    c.phone,
    c.area,
    c.address,
    c.pppoe || null,
    c.plan,
    c.price,
    c.dueDay,
    c.sales,
    c.commission,
    c.state,
  ]
  if (!old) {
    id = next(db, 'ARY', 6)
    db.run(
      'INSERT INTO customers(id,name,phone,area,address,pppoe,plan,price,dueDay,sales,commission,state,start,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id,
      ...fields,
      c.state === 'Aktif' ? day : null,
      day,
    )
  } else {
    db.run(
      'UPDATE customers SET name=?,phone=?,area=?,address=?,pppoe=?,plan=?,price=?,dueDay=?,sales=?,commission=?,state=?,revision=revision+1 WHERE id=?',
      ...fields,
      id,
    )
    if (c.pppoe !== (old.pppoe || '') || c.state !== old.state)
      db.run('DELETE FROM metrics WHERE customer=?', id)
  }
  audit(
    db,
    user.name,
    (old ? 'Updated customer' : 'Added customer') + ' · ' + labelFor(c.state),
    id,
  )
  if (!old && c.state === 'Pemasangan')
    createTicket(
      db,
      user.name,
      {
        kind: 'PSB',
        customer: id,
        title: 'Install ' + c.plan,
        priority: 'Normal',
      },
      'Registrasi',
    )
  const invoice = issue(db, byId(db, 'customers', id), day, user.name)
  return { id, invoice }
}
function ticketNotice(db, t, c, tech) {
  const title = {
    PSB: 'New installation',
    GGN: 'Service issue',
    MTC: 'Maintenance',
  }[t.kind]
  notice(
    db,
    t.id + '-' + t.revision,
    t.id,
    'Teknis',
    title +
      ' • ' +
      t.id +
      '\n' +
      c.id +
      ' · ' +
      c.area +
      '\nPriority · ' +
      labelFor(t.priority) +
      ' · ' +
      labelFor(t.status) +
      '\nTechnician · ' +
      (tech || 'Unassigned') +
      '\nSource · ' +
      labelFor(t.source) +
      ' · Open Preventix for details',
  )
}
export function createTicket(db, actor, input, source = 'Operator') {
  const p = z
    .object({
      customer: line,
      kind: z.enum(['GGN', 'PSB', 'MTC']),
      priority: z.enum(['Normal', 'Tinggi', 'Kritis']),
      title: line,
    })
    .parse(input)
  const c = byId(db, 'customers', p.customer)
  check(
    p.kind !== 'PSB' || source === 'Registrasi',
    'Installation tickets are created during registration',
    422,
  )
  const id = next(db, p.kind + '-' + localDate().replaceAll('-', ''), 3)
  db.run(
    "INSERT INTO tickets(id,kind,customer,priority,title,source,status,created) VALUES(?,?,?,?,?,?,'Baru',?)",
    id,
    p.kind,
    p.customer,
    p.priority,
    p.title,
    source,
    now(),
  )
  ticketNotice(db, byId(db, 'tickets', id), c)
  audit(db, actor, 'Opened ticket · ' + labelFor(source), id)
  return { id }
}
export function report(db, actor, input, ticket = null) {
  const p = z
    .object({
      customer: line,
      category: line,
      details: z.string().trim().min(1).max(2000),
    })
    .parse(input)
  byId(db, 'customers', p.customer)
  const id = next(db, 'RPT-' + localDate().replaceAll('-', ''))
  db.run(
    'INSERT INTO reports VALUES(?,?,?,?,?,?,?)',
    id,
    ticket,
    p.customer,
    actor,
    now(),
    p.category,
    p.details,
  )
  audit(db, actor, 'Added technical report', id)
  return { id }
}
export function updateTicket(db, user, id, input) {
  check(['NOCC', 'Teknisi'].includes(user.role), 'Access denied', 403)
  const t = byId(db, 'tickets', id)
  const c = byId(db, 'customers', t.customer)
  if (user.role === 'NOCC')
    check(c.area === user.area, 'This ticket is outside your assignment', 403)
  const p = z
    .object({
      status: z.enum(['Diproses', 'Menunggu', 'Verifikasi', 'Selesai']),
      technician: z.number().int().positive(),
      revision: z.number().int(),
      material: optionalText,
      optical: optionalText,
      port: optionalText,
      cause: optionalText,
      resolution: optionalText,
    })
    .parse(input)
  check(
    !t.closed && p.revision === t.revision,
    'This ticket has changed or is already closed',
    409,
  )
  const tech = byId(db, 'users', p.technician)
  check(tech.enabled && tech.role === 'Teknisi', 'Invalid technician', 422)
  if (user.role === 'Teknisi')
    check(
      tech.id === user.id &&
        t.technician === user.id &&
        t.status !== 'Verifikasi',
      'This ticket is not available for you to edit',
      403,
    )
  const done = p.status === 'Selesai'
  if (p.status === 'Verifikasi') {
    check(
      user.role === 'Teknisi' && p.resolution && (t.kind !== 'GGN' || p.cause),
      'Complete the technician report',
      422,
    )
  }
  if (p.status === 'Verifikasi') {
    check(
      db.one(
        'SELECT 1 FROM work WHERE ticket=? AND technician=? AND started IS NOT NULL',
        id,
        user.id,
      ),
      'Select Start work before sending the report',
      422,
    )
    db.run(
      `INSERT INTO work(ticket,technician,finished,material,optical,port) VALUES(?,?,?,?,?,?)
     ON CONFLICT(ticket) DO UPDATE SET finished=excluded.finished,material=excluded.material,optical=excluded.optical,port=excluded.port`,
      id,
      user.id,
      now(),
      p.material,
      p.optical,
      p.port,
    )
  }
  if (user.role === 'NOCC' && !done) {
    if (t.technician !== tech.id) db.run('DELETE FROM work WHERE ticket=?', id)
    else db.run('UPDATE work SET finished=NULL WHERE ticket=?', id)
    p.cause = t.technician === tech.id ? t.cause || '' : ''
    p.resolution = t.technician === tech.id ? t.resolution || '' : ''
  }
  if (done) {
    check(
      user.role === 'NOCC' &&
        t.status === 'Verifikasi' &&
        t.technician === tech.id,
      'NOCC must review the technician report first',
      403,
    )
    p.cause = t.cause
    p.resolution = t.resolution
    check(
      p.resolution && (t.kind !== 'GGN' || p.cause),
      'Enter the root cause and work performed',
      422,
    )
    if (t.kind === 'PSB') {
      check(c.state === 'Pemasangan', 'The service status has changed', 409)
      db.run(
        "UPDATE customers SET state='Aktif',start=?,revision=revision+1 WHERE id=?",
        localDate(),
        c.id,
      )
      issue(db, byId(db, 'customers', c.id), localDate(), user.name)
      audit(db, user.name, 'Activated service', c.id)
    }
    report(
      db,
      tech.name + ' (#' + tech.id + ')',
      {
        customer: c.id,
        category: t.kind,
        details: [p.cause, p.resolution].filter(Boolean).join(' · '),
      },
      id,
    )
  }
  db.run(
    'UPDATE tickets SET status=?,technician=?,closed=?,cause=?,resolution=?,revision=revision+1 WHERE id=?',
    p.status,
    tech.id,
    done ? now() : null,
    p.cause,
    p.resolution,
    id,
  )
  ticketNotice(db, byId(db, 'tickets', id), c, tech.name)
  audit(db, user.name, labelFor(p.status) + ' · ' + tech.name, id)
  return { id }
}

const seconds = z.number().int().nonnegative().nullable().default(null)
const instant = z.iso
  .datetime({ offset: true })
  .transform((v) => new Date(v).toISOString())
export function observe(db, input, actor = 'Monitor', source = null) {
  const m = z
    .object({
      customer: line,
      ppp: z.enum(['Online', 'Offline', 'Unknown']),
      optic: z.enum(['Normal', 'LOS', 'Unknown']),
      rx: z.number().min(-100).max(20).nullish(),
      temp: z.number().min(-40).max(150).nullish(),
      sampled: instant,
      sessionUptime: seconds,
      deviceUptime: seconds,
      lastInform: instant.nullish(),
      maintenance: z.boolean().default(false),
    })
    .parse(input)
  const c = byId(db, 'customers', m.customer)
  const prev = db.one('SELECT * FROM metrics WHERE customer=?', c.id)
  const time = Date.parse(m.sampled)
  check(
    time <= Date.now() + 30000 &&
      (!m.lastInform || Date.parse(m.lastInform) <= time),
    'Invalid sample time',
    422,
  )
  if (prev && m.sampled <= prev.sampled) return { ignored: true }
  const scheduled = db.one(
    `SELECT 1 FROM maintenance_windows WHERE area=? AND (customer IS NULL OR customer=?)
  AND starts<=? AND ends>? AND (cancelled IS NULL OR cancelled>?)`,
    c.area,
    c.id,
    m.sampled,
    m.sampled,
    m.sampled,
  )
  if (scheduled) m.maintenance = true
  if (source) recordService(db, m, source)
  const suspect =
    c.state === 'Aktif' &&
    !m.maintenance &&
    m.ppp === 'Offline' &&
    m.optic === 'LOS'
  const continuous =
    prev?.downSince &&
    time - Date.parse(prev.sampled) <= 360000 &&
    !db.one(
      'SELECT 1 FROM maintenance_windows WHERE area=? AND (customer IS NULL OR customer=?) AND starts<=? AND ends>? AND (cancelled IS NULL OR (cancelled>starts AND cancelled>?))',
      c.area,
      c.id,
      m.sampled,
      prev.sampled,
      prev.sampled,
    )
  const since = suspect ? (continuous ? prev.downSince : m.sampled) : null
  db.run(
    'INSERT OR REPLACE INTO metrics VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    c.id,
    m.ppp,
    m.optic,
    m.rx ?? null,
    m.temp ?? null,
    m.deviceUptime,
    m.sessionUptime,
    m.lastInform ?? null,
    m.sampled,
    since,
    +m.maintenance,
  )
  if (
    since &&
    time - Date.parse(since) >= 300000 &&
    Date.now() - time <= 360000 &&
    !db.one(
      "SELECT 1 FROM tickets WHERE kind='GGN' AND customer=? AND closed IS NULL",
      c.id,
    )
  ) {
    const latest = db.one(
      "SELECT MAX(closed) AS last FROM tickets WHERE kind='GGN' AND customer=?",
      c.id,
    )
    if (!latest.last || latest.last < since)
      return createTicket(
        db,
        actor,
        {
          customer: c.id,
          title: 'PPPoE offline and optical signal lost',
          kind: 'GGN',
          priority: 'Tinggi',
        },
        'Monitor',
      )
  }
  return { recorded: true }
}
