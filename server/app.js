import { health, jobRoutes } from './jobs.js'
import { maintenance, maintenanceState } from './controls.js'
import { bookRoutes, bookState } from './books.js'
import { infrastructure } from './infrastructure.js'
import { vmSeries } from './lab-metrics.js'
import { samples, prune } from './telemetry.js'
import { attendance } from './performance.js'
import { fieldRoutes, fieldState } from './field.js'
import { financeRoutes, financeState, allocate } from './finance.js'
import { chatRoutes } from './chat.js'
import { portal } from './portal.js'
import { referrer, referral } from './sales.js'
import { customerAuth } from './customer-auth.js'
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
  line,
  money,
} from './core.js'
import {
  cashEntry,
  payFee,
  payout,
  cycle,
  followup,
  settle,
} from './billing.js'
import {
  createTicket,
  review,
  submitApplication,
  saveCustomer,
  report,
  updateTicket,
  observe,
} from './operations.js'
import { checkout, refresh } from './sandbox.js'

import {
  dashboard,
  publicFields,
  requireTicket,
  requireArea,
  requireCheckedReceipt,
  actor,
  recorded,
  reconcile,
} from './access.js'
import { acceptCode } from './mfa.js'

function validationMessage(field) {
  const fields = {
    name: 'name',
    email: 'email address',
    password: 'password',
    otp: 'authentication code',
    area: 'service area',
    plan: 'plan name',
    planId: 'plan',
    price: 'monthly fee',
    phone: 'WhatsApp number',
    dueDay: 'due day of month',
    pppoe: 'PPPoE username',
    amount: 'amount',
    customerRef: 'service ID',
    account: 'account holder or cashier',
    reference: 'reference number',
    via: 'payment method',
    technician: 'assigned technician',
    customer: 'customer',
    promised: 'promised payment date',
    title: 'issue summary',
    date: 'date',
    role: 'role',
    state: 'service status',
    status: 'status',
    priority: 'priority',
    commission: 'commission',
    sales: 'sales rep',
    category: 'category',
    resolution: 'work details',
    cause: 'root cause',
    details: 'work details',
    period: 'billing period',
    deviceUptime: 'device uptime',
    sessionUptime: 'session uptime',
    temp: 'temperature',
    rx: 'optical power',
  }
  return Object.hasOwn(fields, field)
    ? 'Check the ' + fields[field] + '.'
    : 'Check the form and try again.'
}
const digest = (v) => createHash('sha256').update(v).digest('hex')
const finance = ['Finance'],
  ops = ['NOCC'],
  admin = ['Admin']
export function createApp(
  db,
  {
    demo = false,
    key = '',
    sendOtp = null,
    scheduled = false,
    channels = [],
    monitorToken = '',
    secure = true,
    requireCustomerOtp = secure || demo || !!sendOtp,
    readOnly = false,
    keys = null,
    routers = () => [],
    lab = null,
  } = {},
) {
  if (secure && !demo && !keys)
    throw Error('Shared access requires STAFF_TOTP_FILE')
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
  app.use('/api/cash-import', express.json({ limit: '512kb' }))
  app.use(['/api/photos', '/api/chats'], express.json({ limit: '760kb' }))
  app.use('/api', express.json({ limit: '32kb' }), (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (
      req.method !== 'GET' &&
      (!req.is('application/json') || req.get('X-Preventix') !== '1')
    )
      throw new Problem('Invalid request', 403)
    next()
  })
  app.get('/api/health', (_, res) => {
    const { ok } = health(db, scheduled)
    res.status(ok ? 200 : 503).json({ ok })
  })
  app.get('/api/auth-info', (req, res) => res.json({ staffMfa: !!keys }))
  if (readOnly)
    app.use('/api', (req, res, next) => {
      if (
        req.method === 'GET' ||
        (req.method === 'POST' && ['/login', '/logout'].includes(req.path))
      )
        return next()
      throw new Problem('This preview is read-only', 403)
    })
  if (monitorToken.length >= 32 && !demo && !readOnly)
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
          'Invalid token',
          401,
        )
        res.json(db.tx(() => observe(db, req.body, 'Monitor', 'collector')))
      },
    )
  const publicLimit = rateLimit({
    windowMs: 900000,
    limit: 40,
    message: { error: 'Please try again later.' },
  })
  app.get('/api/referral/:code', publicLimit, (req, res) => {
    referrer(db, req.params.code)
    res.json({
      plans: db.all(
        'SELECT id,name,price FROM plans WHERE enabled=1 ORDER BY name',
      ),
    })
  })
  app.post('/api/referral/:code', publicLimit, (req, res) => {
    db.tx(() =>
      submitApplication(
        db,
        referrer(db, req.params.code),
        { ...req.body, dueDay: 10 },
        'Referral',
      ),
    )
    res.json({ ok: true })
  })
  const authenticateCustomer = customerAuth(db, { demo, sendOtp })
  const cookie = { httpOnly: true, secure, sameSite: 'strict', path: '/' }
  app.post(
    '/api/login',
    rateLimit({
      windowMs: 900000,
      limit: 20,
      skipSuccessfulRequests: true,
      message: { error: 'Too many sign-in attempts. Try again later.' },
    }),
    async (req, res) => {
      const { email, password, otp, challenge } = z
        .object({
          email: z.email(),
          password: z.string().max(160),
          otp: z.string().max(6).optional(),
          challenge: z.string().length(40).optional(),
        })
        .parse(req.body)
      const user = db.one(
        'SELECT * FROM users WHERE enabled=1 AND email=?',
        email,
      )
      if (
        !(await passwordValid(user, password)) ||
        !db.one(
          'SELECT id FROM users WHERE id=? AND enabled=1 AND hash=?',
          user.id,
          user.hash,
        ) ||
        !acceptCode(db, user, keys, otp)
      ) {
        audit(db, user ? actor(user) : 'Unknown', 'Sign-in failed', '-')
        throw new Problem(
          'Check your email, password and authentication code.',
          401,
        )
      }
      if (user.role === 'Customer' && requireCustomerOtp) {
        const step = await authenticateCustomer(user, otp, challenge)
        if (step) return res.status(202).json(step)
        check(
          db.one(
            'SELECT id FROM users WHERE id=? AND hash=? AND enabled=1',
            user.id,
            user.hash,
          ),
          'Sign in again',
          401,
        )
      }
      audit(db, actor(user), 'Signed in', '-')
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
      'Please sign in again.',
      401,
    )
    next()
  })
  app.post('/api/logout', (req, res) => {
    db.run('DELETE FROM sessions WHERE token=?', req.token)
    audit(db, actor(req.user), 'Signed out', '-')
    res.clearCookie('preventix', cookie).json({ ok: true })
  })
  // Owner sessions may log out and read. Even future mutating routes require
  // an explicit change here before they can accept an Owner.
  app.use('/api', (req, res, next) => {
    check(
      req.user.role !== 'Owner' || ['GET', 'HEAD'].includes(req.method),
      'Owner access is read-only',
      403,
    )
    next()
  })
  app.get('/api/state', (req, res) => {
    const period = z
      .string()
      .regex(/^20\d\d-(0[1-9]|1[0-2])$/)
      .parse(req.query.period || localDate().slice(0, 7))
    // Never serialize the full port tree in general dashboard responses.
    const data = dashboard(db, req.user, period, () =>
      routers().map(({ ports, ...device }) => device),
    )
    financeState(db, data)
    fieldState(db, data)
    bookState(db, data)
    maintenanceState(db, data)
    res.json({
      ...data,
      demo,
      readOnly: readOnly || req.user.role === 'Owner',
      sandbox: demo && !!key && req.user.role === 'Finance',
    })
  })
  const post = (path, roles, fn, transaction = true) =>
    app.post('/api/' + path, async (req, res) => {
      if (!roles.includes(req.user.role)) {
        throw new Problem('Access denied', 403)
      }
      const call = () => fn(req.user, req.body, req.params.id, req.token)
      const out = transaction ? db.tx(call) : await call()
      res.json(out || { ok: true })
    })
  app.get('/api/infrastructure', (req, res) =>
    res.json(infrastructure(db, req.user, req.query, routers, demo)),
  )
  app.get('/api/vm-metrics', (req, res) =>
    res.json(vmSeries(db, req.user, req.query.minutes, demo ? lab : null)),
  )
  app.get('/api/telemetry', (req, res) =>
    res.json(samples(db, req.user, req.query, routers, demo)),
  )
  if (!readOnly) prune(db)
  jobRoutes(app, post, db, channels, scheduled)
  bookRoutes(post, db)
  maintenance(db, post)
  fieldRoutes(app, post, db)
  post('attendance', ['Finance'], (u, b) => attendance(db, u, b))
  financeRoutes(app, post, db, demo, readOnly)
  portal(app, db, { demo, readOnly })
  chatRoutes(app, post, db, readOnly)
  post('review/:id', admin, (u, b, id) =>
    review(db, { ...u, name: actor(u) }, id, b),
  )
  post('referral', ['Sales', 'Partner'], (u) => referral(db, u))
  post('fees/:id', finance, (u, b, id) =>
    recorded(db, u, payFee(db, actor(u), id, b)),
  )
  post('customers', [...finance, 'Sales', 'Partner'], (u, b) =>
    saveCustomer(db, { ...u, name: actor(u) }, b),
  )
  post('customers/:id', finance, (u, b, id) =>
    saveCustomer(db, { ...u, name: actor(u) }, b, id),
  )
  post('plans', admin, (u, b) => {
    const plan = z.object({ name: line.max(90), price: money }).parse(b)
    const id = db.run(
      'INSERT INTO plans(name,price) VALUES(?,?)',
      plan.name,
      plan.price,
    ).lastInsertRowid
    audit(db, actor(u), 'Added plan', String(id))
    return { id }
  })
  post('plans/:id/retire', admin, (u, b, id) => {
    check(
      db.run('UPDATE plans SET enabled=0 WHERE id=? AND enabled=1', id).changes,
      'This plan is inactive',
      409,
    )
    audit(db, actor(u), 'Deactivated plan', id)
  })
  post('cycle', finance, (u) => cycle(db, localDate(), actor(u)))
  post('followup/:id', finance, (u, b, id) => followup(db, id, actor(u), b))
  post('payments', finance, (u, b) => allocate(db, u, b))
  post('cash', finance, (u, b) => recorded(db, u, cashEntry(db, actor(u), b)))
  post('payout/:id', finance, (u, b, id) => {
    requireCheckedReceipt(db, id)
    return recorded(db, u, payout(db, actor(u), id, b))
  })
  post('reconcile/:id', finance, (u, b, id) => reconcile(db, u, id))
  if (demo)
    post('simulate/:id', finance, (u, b, id) => {
      const i = byId(db, 'invoices', id)
      check(
        !db.one(
          "SELECT 1 FROM checkout WHERE invoice=? AND status IN ('waiting','open')",
          id,
        ),
        'Complete the sandbox transaction first',
        409,
      )
      return recorded(
        db,
        u,
        settle(db, actor(u), {
          invoice: id,
          date: localDate(),
          via: 'Simulasi',
          account: 'Local',
          reference: 'DEMO-' + id,
          amount: i.price,
        }),
      )
    })
  if (demo && key) {
    post('checkout/:id', finance, (u, b, id) => checkout(db, u, id, key), false)
    post('refresh/:id', finance, (u, b, id) => refresh(db, id, key), false)
  }
  post('tickets', [...ops, ...admin], (u, b) => {
    if (u.role === 'NOCC') requireArea(db, u, b.customer)
    return createTicket(db, actor(u), b)
  })
  post('complaints', ['Customer'], (u, b) => {
    const { title } = z.strictObject({ title: line }).parse(b)
    return createTicket(
      db,
      actor(u),
      { customer: u.customerRef, kind: 'GGN', priority: 'Normal', title },
      'Pelanggan',
    )
  })
  post('tickets/:id', [...ops, 'Teknisi'], (u, b, id) => {
    requireTicket(db, u, id)
    return updateTicket(db, { ...u, name: actor(u) }, id, b)
  })
  post('reports', ops, (u, b) => {
    requireArea(db, u, b.customer)
    return report(db, actor(u), b)
  })
  post('observations', ops, (u, b) => {
    requireArea(db, u, b.customer)
    return observe(db, { ...b, sampled: now() }, actor(u), 'field')
  })
  post(
    'users',
    admin,
    async (u, b, id, token) => ({
      id: await addUser(
        db,
        b,
        actor(u),
        () => {
          check(
            !demo || b.email.toLowerCase() !== 'checker@demo.test',
            'Reserved demo identity',
            403,
          )
          check(
            b.role !== 'Owner',
            'Owner accounts are provisioned separately',
            403,
          )
          check(
            !keys || b.role === 'Customer' || keys.has(b.email.toLowerCase()),
            'Set up staff MFA on the server first',
            422,
          )
          check(
            db.one(
              "SELECT 1 FROM sessions s JOIN users u ON u.id=s.uid WHERE s.token=? AND u.id=? AND s.expires>? AND u.enabled=1 AND u.role='Admin'",
              token,
              u.id,
              Date.now(),
            ),
            'Please sign in again.',
            401,
          )
        },
        (newId) => {
          if (demo && b.role === 'Finance' && b.demoPayroll === true) {
            db.run('INSERT INTO payroll_access VALUES(?)', newId)
            audit(db, actor(u), 'Granted demo payroll access', String(newId))
          }
        },
      ),
    }),
    false,
  )
  post('users/:id/revoke', admin, (u, b, id) => {
    check(byId(db, 'users', id).role !== 'Owner', 'Access denied', 403)
    db.run('DELETE FROM sessions WHERE uid=?', id)
    audit(db, actor(u), 'Revoked all sessions', id)
  })
  post('users/:id/toggle', admin, (u, b, id) => {
    check(u.id !== Number(id), 'You cannot deactivate your own account', 403)
    const target = byId(db, 'users', id)
    check(
      !db.one('SELECT 1 FROM retired_demo_accounts WHERE uid=?', target.id),
      'Account retired',
      403,
    )
    check(target.role !== 'Owner', 'Access denied', 403)
    check(
      !keys ||
        target.enabled ||
        target.role === 'Customer' ||
        keys.has(target.email.toLowerCase()),
      'Set up staff MFA on the server first',
      422,
    )
    db.run('UPDATE users SET enabled=1-enabled WHERE id=?', id)
    db.run('DELETE FROM sessions WHERE uid=?', id)
    audit(
      db,
      actor(u),
      byId(db, 'users', id).enabled
        ? 'Activated account'
        : 'Deactivated account',
      id,
    )
  })
  app.use('/api', (req, res) =>
    res.status(404).json({ error: 'Feature unavailable' }),
  )
  app.use(express.static(resolve('dist')))
  app.use((err, req, res, _next) => {
    if (err instanceof z.ZodError)
      return res
        .status(422)
        .json({ error: validationMessage(err.issues[0].path[0]) })
    if (err instanceof Problem) {
      if (err.status === 403 && req.user)
        audit(db, actor(req.user), 'Access denied', req.route?.path || 'API')
      return res.status(err.status).json({ error: err.message })
    }
    if (err.message?.includes('Period is closed'))
      return res
        .status(409)
        .json({ error: 'Month locked. Request a reopening first.' })
    if (err.message?.includes('UNIQUE constraint failed'))
      return res.status(409).json({
        error:
          'Duplicate entry. Check the reference, account, PPPoE username or open ticket.',
      })
    if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large')
      return res.status(400).json({ error: 'Invalid request format' })
    console.error('Service error', req.method, err.code || err.name)
    return res
      .status(500)
      .json({ error: 'Transaction failed. Check your entries and connection.' })
  })
  return app
}
