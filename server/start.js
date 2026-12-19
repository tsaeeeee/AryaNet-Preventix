import { mkdirSync } from 'node:fs'
import { database, addUser, localDate } from './core.js'
import { createApp } from './app.js'
import { cycle } from './billing.js'
import { refresh } from './sandbox.js'
import { parseConfig, routerCache } from './zabbix.js'
import { seed } from './seed.js'

export async function start(demo = false) {
  const host = demo ? '127.0.0.1' : process.env.HOST || '127.0.0.1'
  const port = Number(process.env.PORT || 8080)
  const key = demo ? process.env.MIDTRANS_SANDBOX_KEY || '' : ''
  if (key && !key.startsWith('SB-Mid-server-'))
    throw Error('Gunakan Server Key Midtrans Sandbox saja.')
  if (!demo) mkdirSync('data', { recursive: true, mode: 0o700 })
  const db = database(demo ? ':memory:' : 'data/preventix.sqlite')
  if (demo) await seed(db)
  else if (!db.one('SELECT 1 FROM users')) {
    if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD)
      throw Error(
        'Set ADMIN_EMAIL dan ADMIN_PASSWORD (minimal 12 karakter) saat pertama kali menjalankan aplikasi.',
      )
    await addUser(db, {
      name: 'Administrator',
      role: 'Admin',
      email: process.env.ADMIN_EMAIL,
      password: process.env.ADMIN_PASSWORD,
    })
  }
  const zabbix = routerCache(demo, demo ? null : parseConfig(process.env))
  const app = createApp(db, {
    routers: zabbix.rows,
    demo,
    key,
    secure: !demo && process.env.LOCAL_HTTP !== '1' && host !== '127.0.0.1',
    monitorToken: process.env.MONITOR_TOKEN,
  })
  let billed = ''
  let checking = false
  async function tick() {
    void zabbix.poll()
    const day = localDate()
    if (day !== billed) {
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
            console.warn('Status sandbox belum tersedia', invoice),
          )
      } finally {
        checking = false
      }
    }
  }
  await tick()
  const timer = setInterval(
    () =>
      tick().catch(() =>
        console.error('Siklus tertunda, mencoba lagi dalam satu menit'),
      ),
    60000,
  )
  const server = app.listen(port, host, () =>
    console.log('AryaNet Preventix • http://' + host + ':' + port),
  )
  const stop = () => {
    clearInterval(timer)
    server.close(() => db.close())
  }
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
}
if (import.meta.main) await start()
