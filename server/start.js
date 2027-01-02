import { scheduler, pulse } from './jobs.js'
import { recordRouters, prune } from './telemetry.js'
import { delivery } from './customer-auth.js'
import { mkdirSync } from 'node:fs'
import { database, addUser, localDate } from './core.js'
import { createApp } from './app.js'
import { cycle } from './billing.js'
import { refresh } from './sandbox.js'
import { parseConfig, routerCache } from './zabbix.js'
import { staffKeys } from './mfa.js'
import { seed } from './seed.js'

export async function start(demo = false) {
  const mode = demo ? 'demo' : (process.env.PREVENTIX_MODE ?? 'preview')
  if (!demo && !['preview', 'uat'].includes(mode))
    throw Error('PREVENTIX_MODE must be preview or uat')
  const readOnly = mode === 'preview'
  const host = demo ? '127.0.0.1' : process.env.HOST || '127.0.0.1'
  const secure =
    !demo &&
    (process.env.LOCAL_HTTP === '0' ||
      (host !== '127.0.0.1' && process.env.LOCAL_HTTP !== '1'))
  const keys = demo ? null : staffKeys(process.env.STAFF_TOTP_FILE)
  if (secure && !keys)
    throw Error('Set STAFF_TOTP_FILE before enabling shared access')
  const port = Number(process.env.PORT || 8080)
  const key = demo ? process.env.MIDTRANS_SANDBOX_KEY || '' : ''
  if (key && !key.startsWith('SB-Mid-server-'))
    throw Error('Use a Midtrans Sandbox server key only.')
  if (!demo) mkdirSync('data', { recursive: true, mode: 0o700 })
  const db = database(demo ? ':memory:' : 'data/preventix.sqlite')
  if (demo) await seed(db)
  else if (!db.one('SELECT 1 FROM users')) {
    if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD)
      throw Error(
        'Set ADMIN_EMAIL and ADMIN_PASSWORD (at least 12 characters) on first start.',
      )
    if (keys && !keys.has(process.env.ADMIN_EMAIL.toLowerCase()))
      throw Error('Enroll the initial administrator in MFA')
    await addUser(db, {
      name: 'Administrator',
      role: 'Admin',
      email: process.env.ADMIN_EMAIL,
      password: process.env.ADMIN_PASSWORD,
    })
  }
  // Never carry sessions over a restart, restore, key rotation or mode change.
  if (
    keys &&
    !db
      .all("SELECT email FROM users WHERE enabled=1 AND role='Admin'")
      .some((row) => keys.has(row.email.toLowerCase()))
  )
    throw Error('No active administrator has MFA configured')
  db.run('DELETE FROM sessions')
  const zabbix = routerCache(
    demo,
    demo ? null : parseConfig(process.env),
    (rows) => {
      if (!readOnly && !demo) recordRouters(db, rows)
    },
  )
  const jobs = !demo && !readOnly ? scheduler(db, process.env) : null
  const app = createApp(db, {
    routers: zabbix.rows,
    scheduled: !!jobs,
    channels: jobs?.channels || [],
    requireCustomerOtp: true,
    sendOtp: demo ? null : delivery(process.env),
    readOnly,
    demo,
    key,
    secure,
    keys,
    monitorToken: process.env.MONITOR_TOKEN,
  })
  let billed = ''
  let checking = false
  async function tick() {
    void zabbix.poll()
    if (!readOnly) prune(db)
    const day = localDate()
    if (!readOnly && day !== billed) {
      db.tx(() => cycle(db, day))
      billed = day
    }
    if (key && !checking) {
      checking = true
      try {
        for (const { invoice } of db.all(
          "SELECT invoice FROM checkout WHERE status='open'",
        ))
          await refresh(db, invoice, key).catch(() =>
            console.warn('Sandbox status unavailable', invoice),
          )
      } finally {
        checking = false
      }
    }
  }
  async function run() {
    try {
      await tick()
      if (jobs) pulse(db, 'scheduler', true)
    } catch (e) {
      if (jobs) pulse(db, 'scheduler', false)
      else throw e
      console.error('Scheduled tasks failed')
    }
    jobs?.tick()
  }
  await run()
  const timer = setInterval(
    () =>
      run().catch(() =>
        console.error('Billing cycle delayed. Retrying in one minute.'),
      ),
    60000,
  )
  const server = app.listen(port, host, () =>
    console.log(
      'AryaNet Preventix • ' + mode + ' • http://' + host + ':' + port,
    ),
  )
  const stop = () => {
    clearInterval(timer)
    server.close(async () => {
      await jobs?.wait()
      db.close()
    })
  }
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
}
if (import.meta.main) await start()
