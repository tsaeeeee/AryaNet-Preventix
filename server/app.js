import express from 'express'
import helmet from 'helmet'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { resolve } from 'node:path'
import {
  addUser,
  passwordValid,
  localDate,
  check,
  Problem,
  byId,
  audit,
  now,
} from './core.js'
import {
  cashEntry,
  payout,
  manualPay,
  cycle,
  followup,
  settle,
} from './billing.js'
import {
  createTicket,
  saveCustomer,
  report,
  updateTicket,
  observe,
} from './operations.js'
import { checkout, refresh } from './sandbox.js'

const digest = (v) => createHash('sha256').update(v).digest('hex')
const finance = ['Admin', 'Finance'],
  operations = ['Admin', 'Teknisi'],
  admin = ['Admin']
const publicFields = 'id,name,email,role,enabled'
function dashboard(db, me, period) {
  const owner = me.role === 'Sales'
  const ops = operations.includes(me.role),
    billing = finance.includes(me.role)
  const mine = owner ? ' WHERE sales=?' : ''
  const args = owner ? [me.id] : []
  const users =
    me.role === 'Admin'
      ? db.all('SELECT ' + publicFields + ' FROM users ORDER BY name')
      : db.all(
          "SELECT id,name,role,enabled FROM users WHERE enabled=1 AND (role IN ('Teknisi','Admin','Sales') OR id=?)",
          me.id,
        )
  const customers = db.all(
    'SELECT * FROM customers' + mine + ' ORDER BY id DESC',
    ...args,
  )
  if (!billing)
    for (const c of customers) {
      if (!owner) delete c.commission
    }
  return {
    me,
    period,
    day: localDate(),
    users,
    customers,
    invoices: billing
      ? db.all(
          `SELECT i.*, l.id AS payment,l.date AS paidOn,l.via,co.url,co.status AS checkout,
   CASE WHEN l.id IS NOT NULL THEN 'Lunas' WHEN i.followup!='Outstanding' THEN i.followup WHEN i.due<? THEN 'Terlambat' ELSE 'Outstanding' END AS status
   FROM invoices i LEFT JOIN ledger l ON l.invoice=i.id LEFT JOIN checkout co ON co.invoice=i.id WHERE i.period=? ORDER BY i.id DESC`,
          localDate(),
          period,
        )
      : [],
    ledger: billing
      ? db.all(
          'SELECT l.*,i.customer,c.pppoe,c.area,c.name FROM ledger l LEFT JOIN invoices i ON i.id=l.invoice LEFT JOIN receipt_customers c ON c.receipt=l.id WHERE substr(l.date,1,7)=? ORDER BY l.date DESC,l.rowid DESC',
          period,
        )
      : [],
    tickets: ops
      ? db.all(
          'SELECT * FROM tickets ORDER BY closed IS NULL DESC,created DESC',
        )
      : [],
    metrics: ops ? db.all('SELECT * FROM metrics') : [],
    reports: ops
      ? db.all(
          "SELECT * FROM reports WHERE substr(datetime(date,'+7 hours'),1,7)=? ORDER BY date DESC",
          period,
        )
      : [],
    sales:
      billing || owner
        ? db.all(
            'SELECT * FROM commissions' + mine + ' ORDER BY receipt DESC',
            ...args,
          )
        : [],
    notices: owner
      ? []
      : db.all(
          'SELECT * FROM notices ' +
            (me.role === 'Teknisi'
              ? "WHERE target='Teknis'"
              : me.role === 'Finance'
                ? "WHERE target!='Teknis'"
                : '') +
            ' ORDER BY id DESC LIMIT 500',
        ),
    audit:
      me.role === 'Admin'
        ? db.all('SELECT * FROM audit ORDER BY id DESC LIMIT 500')
        : [],
  }
}
export function createApp(
  db,
  {
    demo = false,
    key = '',
    monitorToken = '',
    secure = true,
    routers = () => [],
  } = {},
) {
  const app = express()
  app.disable('x-powered-by')
  app.use(
    helmet({
      strictTransportSecurity: secure ? undefined : false,
      contentSecurityPolicy: {
        directives: { upgradeInsecureRequests: secure ? [] : null },
      },
    }),
  )
  app.use('/api', express.json({ limit: '32kb' }), (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (
      req.method !== 'GET' &&
      (!req.is('application/json') || req.get('X-Preventix') !== '1')
    )
      throw new Problem('Permintaan tidak valid', 403)
    next()
  })
  if (monitorToken.length >= 32 && !demo)
    app.post(
      '/api/monitor',
      rateLimit({ windowMs: 60000, limit: 2000 }),
      (req, res) => {
        const token = req.get('Authorization') || ''
        check(
          timingSafeEqual(
            Buffer.from(digest(token)),
            Buffer.from(digest('Bearer ' + monitorToken)),
          ),
          'Token tidak valid',
          401,
        )
        res.json(db.tx(() => observe(db, req.body)))
      },
    )
  const cookie = { httpOnly: true, secure, sameSite: 'strict', path: '/' }
  app.post(
    '/api/login',
    rateLimit({
      windowMs: 900000,
      limit: 20,
      skipSuccessfulRequests: true,
      message: { error: 'Terlalu banyak percobaan masuk' },
    }),
    async (req, res) => {
      const { email, password } = z
        .object({ email: z.email(), password: z.string().max(160) })
        .parse(req.body)
      const user = db.one(
        'SELECT * FROM users WHERE enabled=1 AND email=?',
        email,
      )
      check(
        await passwordValid(user, password),
        'Email atau kata sandi salah',
        401,
      )
      const session = randomBytes(32).toString('hex'),
        ttl = 8 * 3600000
      db.run('DELETE FROM sessions WHERE expires<=?', Date.now())
      db.run(
        'INSERT INTO sessions VALUES(?,?,?)',
        digest(session),
        user.id,
        Date.now() + ttl,
      )
      res
        .cookie('preventix', session, { ...cookie, maxAge: ttl })
        .json({ ok: true })
    },
  )
  app.use('/api', (req, res, next) => {
    const raw =
      req
        .get('cookie')
        ?.match(/(?:^|;\s*)preventix=([a-f0-9]{64})(?:;|$)/)?.[1] || ''
    req.token = digest(raw)
    req.user = check(
      db.one(
        'SELECT ' +
          publicFields +
          ' FROM users WHERE enabled=1 AND id=(SELECT uid FROM sessions WHERE token=? AND expires>?)',
        req.token,
        Date.now(),
      ),
      'Silakan masuk kembali',
      401,
    )
    next()
  })
  app.post('/api/logout', (req, res) => {
    db.run('DELETE FROM sessions WHERE token=?', req.token)
    res.clearCookie('preventix', cookie).json({ ok: true })
  })
  app.get('/api/state', (req, res) => {
    const period = z
      .string()
      .regex(/^20\d\d-(0[1-9]|1[0-2])$/)
      .parse(req.query.period || localDate().slice(0, 7))
    res.json({
      ...dashboard(db, req.user, period),
      routers: operations.includes(req.user.role) ? routers() : [],
      demo,
      sandbox: demo && !!key,
    })
  })
  const post = (path, roles, fn, transaction = true) =>
    app.post('/api/' + path, async (req, res) => {
      check(roles.includes(req.user.role), 'Akses terbatas', 403)
      const call = () => fn(req.user, req.body, req.params.id)
      const out = transaction ? db.tx(call) : await call()
      res.json(out || { ok: true })
    })
  post('customers', [...finance, 'Sales'], (u, b) => saveCustomer(db, u, b))
  post('customers/:id', finance, (u, b, id) => saveCustomer(db, u, b, id))
  post('cycle', finance, (u) => cycle(db, localDate(), u.name))
  post('followup/:id', finance, (u, b, id) => followup(db, id, u.name, b))
  post('payments', finance, (u, b) => manualPay(db, u.name, b))
  post('cash', finance, (u, b) => cashEntry(db, u.name, b))
  post('payout/:id', finance, (u, b, id) => payout(db, u.name, id, b))
  post('reconcile/:id', finance, (u, b, id) => {
    check(
      db.run(
        'UPDATE ledger SET reconciled=? WHERE id=? AND reconciled IS NULL',
        now(),
        id,
      ).changes,
      'Sudah direkonsiliasi atau tidak ditemukan',
      409,
    )
    audit(db, u.name, 'Rekonsiliasi', id)
  })
  if (demo)
    post('simulate/:id', finance, (u, b, id) => {
      const i = byId(db, 'invoices', id)
      check(
        !db.one(
          "SELECT 1 FROM checkout WHERE invoice=? AND status IN ('waiting','open')",
          id,
        ),
        'Selesaikan transaksi sandbox',
        409,
      )
      return settle(db, u.name, {
        invoice: id,
        date: localDate(),
        via: 'Simulasi',
        account: 'Lokal',
        reference: 'DEMO-' + id,
        amount: i.price,
      })
    })
  if (demo && key) {
    post(
      'checkout/:id',
      finance,
      (u, b, id) => checkout(db, u.name, id, key),
      false,
    )
    post('refresh/:id', finance, (u, b, id) => refresh(db, id, key), false)
  }
  post('tickets', operations, (u, b) => createTicket(db, u.name, b))
  post('tickets/:id', operations, (u, b, id) => updateTicket(db, u, id, b))
  post('reports', operations, (u, b) => report(db, u.name, b))
  post('observations', operations, (u, b) =>
    observe(db, { ...b, sampled: now() }, u.name),
  )
  post(
    'users',
    admin,
    async (u, b) => ({ id: await addUser(db, b, u.name) }),
    false,
  )
  post('users/:id/toggle', admin, (u, b, id) => {
    check(u.id !== Number(id), 'Tidak dapat menonaktifkan akun sendiri', 403)
    byId(db, 'users', id)
    db.run('UPDATE users SET enabled=1-enabled WHERE id=?', id)
    db.run('DELETE FROM sessions WHERE uid=?', id)
    audit(db, u.name, 'Ubah akses akun', id)
  })
  app.use('/api', (req, res) =>
    res.status(404).json({ error: 'Fitur tidak tersedia' }),
  )
  app.use(express.static(resolve('dist')))
  app.use((err, req, res, _next) => {
    if (err instanceof z.ZodError)
      return res
        .status(422)
        .json({ error: 'Periksa isian ' + err.issues[0].path.join('.') })
    if (err instanceof Problem)
      return res.status(err.status).json({ error: err.message })
    if (err.message?.includes('UNIQUE constraint failed'))
      return res.status(409).json({
        error:
          'Duplikat. Periksa nomor referensi, akun, PPPoE, atau tiket aktif.',
      })
    if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large')
      return res.status(400).json({ error: 'Format tidak valid' })
    console.error('Kesalahan layanan', req.method, err.code || err.name)
    return res
      .status(500)
      .json({ error: 'Transaksi gagal. Periksa data dan koneksi.' })
  })
  return app
}
