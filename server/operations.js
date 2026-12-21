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
export function saveCustomer(db, user, input, id = null, day = localDate()) {
  check(
    user.role === 'Finance' || (user.role === 'Sales' && !id),
    'Akses terbatas',
    403,
  )
  const old = id ? byId(db, 'customers', id) : null
  if (user.role === 'Sales') {
    const plan = check(
      db.one(
        'SELECT name,price FROM plans WHERE id=? AND enabled=1',
        z.number().int().positive().parse(input.planId),
      ),
      'Paket tidak aktif',
      422,
    )
    input = {
      ...input,
      plan: plan.name,
      price: plan.price,
      pppoe: '',
      sales: user.id,
      commission: 0,
      state: 'Pemasangan',
    }
  }
  const c = subscriber.parse(input)
  if (c.sales)
    check(
      db.one(
        "SELECT 1 FROM users WHERE id=? AND role='Sales' AND enabled=1",
        c.sales,
      ),
      'Sales tidak tersedia',
      422,
    )
  if (c.commission) check(c.sales, 'Pilih sales terlebih dulu', 422)
  if (old) {
    check(
      input.revision === old.revision,
      'Data berubah, muat ulang halaman',
      409,
    )
    check(
      (old.state === 'Pemasangan') === (c.state === 'Pemasangan'),
      'Selesaikan tiket PSB untuk mengaktifkan layanan',
      409,
    )
    check(
      (old.sales === c.sales && old.commission === c.commission) ||
        !db.one(
          'SELECT 1 FROM ledger l JOIN invoices i ON i.id=l.invoice WHERE i.customer=?',
          id,
        ),
      'Sales dan komisi sudah dikunci sejak pembayaran pertama',
      409,
    )
  } else
    check(
      ['Aktif', 'Pemasangan'].includes(c.state),
      'Status awal tidak valid',
      422,
    )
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
    (old ? 'Perbarui' : 'Tambah') + ' pelanggan · ' + c.state,
    id,
  )
  if (!old && c.state === 'Pemasangan')
    createTicket(
      db,
      user.name,
      {
        kind: 'PSB',
        customer: id,
        title: 'Pemasangan ' + c.plan,
        priority: 'Normal',
      },
      'Registrasi',
    )
  const invoice = issue(db, byId(db, 'customers', id), day, user.name)
  return { id, invoice }
}
function ticketNotice(db, t, c, tech) {
  const title = {
    PSB: 'Pemasangan baru',
    GGN: 'Gangguan',
    MTC: 'Pemeliharaan',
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
      '\nPrioritas ' +
      t.priority +
      ' · ' +
      t.status +
      '\nTeknisi ' +
      (tech || 'belum ditugaskan') +
      '\nSumber ' +
      t.source +
      ' · Buka Preventix untuk detail',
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
    'PSB dibuat saat registrasi',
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
  audit(db, actor, 'Buka tiket · ' + source, id)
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
  audit(db, actor, 'Catat laporan teknis', id)
  return { id }
}
export function updateTicket(db, user, id, input) {
  check(['NOCC', 'Teknisi'].includes(user.role), 'Akses terbatas', 403)
  const t = byId(db, 'tickets', id)
  const c = byId(db, 'customers', t.customer)
  if (user.role === 'NOCC')
    check(c.area === user.area, 'Tiket di luar penugasan', 403)
  const p = z
    .object({
      status: z.enum(['Diproses', 'Menunggu', 'Verifikasi', 'Selesai']),
      technician: z.number().int().positive(),
      revision: z.number().int(),
      cause: optionalText,
      resolution: optionalText,
    })
    .parse(input)
  check(
    !t.closed && p.revision === t.revision,
    'Tiket berubah atau sudah selesai',
    409,
  )
  const tech = byId(db, 'users', p.technician)
  check(tech.enabled && tech.role === 'Teknisi', 'Pelaksana tidak valid', 422)
  if (user.role === 'Teknisi')
    check(
      tech.id === user.id &&
        t.technician === user.id &&
        t.status !== 'Verifikasi',
      'Tiket milik teknisi lain',
      403,
    )
  const done = p.status === 'Selesai'
  if (p.status === 'Verifikasi') {
    check(
      user.role === 'Teknisi' && p.resolution && (t.kind !== 'GGN' || p.cause),
      'Lengkapi laporan teknisi',
      422,
    )
  }
  if (user.role === 'NOCC' && !done) {
    p.cause = t.technician === tech.id ? t.cause || '' : ''
    p.resolution = t.technician === tech.id ? t.resolution || '' : ''
  }
  if (done) {
    check(
      user.role === 'NOCC' &&
        t.status === 'Verifikasi' &&
        t.technician === tech.id,
      'Perlu verifikasi NOCC atas laporan teknisi',
      403,
    )
    p.cause = t.cause
    p.resolution = t.resolution
    check(
      p.resolution && (t.kind !== 'GGN' || p.cause),
      'Lengkapi penyebab dan tindakan',
      422,
    )
    if (t.kind === 'PSB') {
      check(c.state === 'Pemasangan', 'Status pelanggan sudah berubah', 409)
      db.run(
        "UPDATE customers SET state='Aktif',start=?,revision=revision+1 WHERE id=?",
        localDate(),
        c.id,
      )
      issue(db, byId(db, 'customers', c.id), localDate(), user.name)
      audit(db, user.name, 'Aktivasi PSB', c.id)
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
  audit(db, user.name, p.status + ' · ' + tech.name, id)
  return { id }
}

const seconds = z.number().int().nonnegative().nullable().default(null)
const instant = z.iso
  .datetime({ offset: true })
  .transform((v) => new Date(v).toISOString())
export function observe(db, input, actor = 'Monitor') {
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
    'Waktu sampel tidak valid',
    422,
  )
  if (prev && m.sampled <= prev.sampled) return { ignored: true }
  const suspect =
    c.state === 'Aktif' &&
    !m.maintenance &&
    m.ppp === 'Offline' &&
    m.optic === 'LOS'
  const continuous =
    prev?.downSince && time - Date.parse(prev.sampled) <= 360000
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
          title: 'Sesi PPPoE terputus dan sinyal optik hilang',
          kind: 'GGN',
          priority: 'Tinggi',
        },
        'Monitor',
      )
  }
  return { recorded: true }
}
