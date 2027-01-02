import { labMetrics } from './lab-metrics.js'
import { DatabaseSync } from 'node:sqlite'
import {
  linkSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs'
import { join } from 'node:path'
import { addUser, database } from './core.js'
import { createApp } from './app.js'
import { seed } from './seed.js'
import { cycle } from './billing.js'
import { routerCache } from './zabbix.js'
import { demoHttps } from './demo-https.js'

// Separate from both the in-memory demo and the shared UAT entry point.
const file = 'synthetic.sqlite'
const appId = 0x41525944
const accounts = ['admin', 'sales', 'teknisi', 'finance', 'nocc', 'customer']

export async function initializeDemo(dir, text) {
  if (readdirSync(dir).length !== 0)
    throw Error('Expected an empty demo directory')
  const rows = text
    .trim()
    .split('\n')
    .map((line) => line.split(' '))
    .filter(([email]) => email !== 'checker@demo.test')
  const credentials = new Map(rows)
  if (
    rows.length !== accounts.length ||
    rows.some((row) => row.length !== 2) ||
    new Set(credentials.values()).size !== accounts.length ||
    accounts.some(
      (name) => !/^[0-9a-f]{32}$/.test(credentials.get(name + '@demo.test')),
    )
  )
    throw Error('Invalid demo credentials')
  const temp = mkdtempSync(join(dir, '.seed-'))
  const path = join(temp, file)
  try {
    const db = database(path)
    try {
      await seed(db, credentials)
      for (const user of [
        {
          email: 'nocc@demo.test',
          name: 'Rizky Pratama',
          role: 'NOCC',
          area: 'Sawojajar',
          site: 'North POP',
        },
        {
          email: 'customer@demo.test',
          name: 'Alma Utama',
          role: 'Customer',
          customerRef: 'ARY-000001',
        },
      ])
        await addUser(db, { ...user, password: credentials.get(user.email) })
      db.tx(() => cycle(db))
      db.run('PRAGMA application_id=' + appId)
      db.one('PRAGMA wal_checkpoint(TRUNCATE)')
    } finally {
      db.close()
    }
    // Atomic create without overwriting another database.
    linkSync(path, join(dir, file))
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

export function openDemo(dir, direct = null, lab = null) {
  const path = join(dir, file)
  const probe = new DatabaseSync(path, { readOnly: true })
  try {
    if (
      probe.prepare('PRAGMA application_id').get().application_id !== appId ||
      probe.prepare('PRAGMA quick_check').get().quick_check !== 'ok'
    )
      throw Error('Expected a healthy Preventix demo database')
  } finally {
    probe.close()
  }
  const db = database(path)
  db.tx(() => {
    db.run('DELETE FROM sessions')
    const old = db.one(
      "SELECT id FROM users WHERE email='checker@demo.test' AND role='Finance'",
    )
    if (old) {
      db.run('DELETE FROM payroll_access WHERE uid=?', old.id)
      db.run('UPDATE users SET enabled=0 WHERE id=?', old.id)
      db.run(
        'INSERT OR IGNORE INTO retired_demo_accounts(uid) VALUES(?)',
        old.id,
      )
    }
  })
  const options = { lab, demo: true, routers: routerCache(true, null).rows }
  try {
    const app = createApp(db, { ...options, secure: false })
    const https = direct
      ? demoHttps(createApp(db, { ...options, secure: true }), direct)
      : null
    return { app, db, https }
  } catch (err) {
    db.close()
    throw err
  }
}

if (import.meta.main) {
  if (
    process.env.PREVENTIX_MODE !== 'demo-2117' ||
    Object.keys(process.env).some((key) =>
      /^(MIDTRANS_|ZABBIX_|MONITOR_TOKEN|STAFF_TOTP_|ADMIN_)/.test(key),
    )
  )
    throw Error('This container only accepts the isolated demo configuration')
  process.umask(0o077)
  if (process.argv[2] === 'init')
    await initializeDemo('data', readFileSync(0, 'utf8'))
  else if (process.argv[2] === 'serve') {
    const {
      DEV_WEB_IP: host,
      DEV_WEB_PORT: port,
      DEV_CLIENT_IP: client,
    } = process.env
    const lab =
      process.env.DEV_VM_METRICS === '1'
        ? labMetrics('/run/metrics', 'data')
        : null
    const { db, app, https } = openDemo(
      'data',
      host !== undefined || client !== undefined
        ? { host, port, client, directory: '/run/preventix-tls' }
        : null,
      lab,
    )
    https?.listen(8443, '0.0.0.0')
    const server = app.listen(8080, '0.0.0.0', () =>
      console.log('Synthetic demo ready'),
    )
    const stop = () => {
      lab?.stop()
      const listeners = https ? [server, https] : [server]
      let remaining = listeners.length
      for (const listener of listeners)
        listener.close(() => {
          if (--remaining === 0) db.close()
        })
    }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
  } else throw Error('Use init or serve')
}
