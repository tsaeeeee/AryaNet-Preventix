import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { mkdir, chmod, rename, unlink, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { localDate, now, check, audit } from './core.js'
import { actor } from './access.js'

export async function snapshot(db, dir, keep = 7, at = Date.now()) {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const meta = await stat(dir)
  if (
    (meta.mode & 0o077) !== 0 ||
    !Number.isInteger(keep) ||
    keep < 1 ||
    keep > 90
  )
    throw Error('Invalid backup configuration')
  const name = 'preventix-' + localDate(at) + '.sqlite'
  const tmp = join(dir, '.' + randomUUID() + '.tmp')
  try {
    await db.snapshot(tmp)
    await chmod(tmp, 0o600)
    const copy = new DatabaseSync(tmp, { readOnly: true })
    try {
      if (
        copy.prepare('PRAGMA quick_check').get().quick_check !== 'ok' ||
        copy.prepare('PRAGMA foreign_key_check').get()
      )
        throw Error('Invalid snapshot')
    } finally {
      copy.close()
    }
    await rename(tmp, join(dir, name))
    const files = (await readdir(dir))
      .filter((f) => /^preventix-\d{4}-\d{2}-\d{2}\.sqlite$/.test(f))
      .sort()
      .reverse()
    for (const file of files.slice(keep))
      if (file !== name) await unlink(join(dir, file))
  } finally {
    for (const path of [tmp, tmp + '-wal', tmp + '-shm'])
      await unlink(path).catch(() => {})
  }
}
export function pulse(db, job, ok, at = Date.now()) {
  db.run(
    `INSERT INTO heartbeat VALUES(?,?,?,?) ON CONFLICT(job) DO UPDATE SET checked=excluded.checked,success=COALESCE(excluded.success,heartbeat.success),failure=excluded.failure`,
    job,
    at,
    ok ? at : null,
    ok ? null : 'Failed',
  )
}
export function health(db, scheduled = false, at = Date.now()) {
  try {
    db.one('SELECT id FROM users LIMIT 1')
    const jobs = db
      .all('SELECT * FROM heartbeat')
      .filter((j) => scheduled || j.job === 'archive')
      .map((j) => ({
        ...j,
        late:
          at - j.checked >
          ({ backup: 26 * 3600000, archive: 70 * 60000 }[j.job] || 180000),
      }))
    const ok =
      (!scheduled ||
        ['scheduler', 'backup', 'archive'].every((k) =>
          jobs.some((j) => j.job === k),
        )) &&
      !jobs.some((j) => j.late || j.failure)
    return { ok, jobs }
  } catch {
    return { ok: false, jobs: [] }
  }
}
// A lease survives a process restart. Remote receivers must also enforce the same key.
export async function deliver(db, channel, send, at = Date.now()) {
  const lease = randomUUID()
  const job = db.one(
    `UPDATE work_queue SET lease=?,due=?,attempts=attempts+1 WHERE id=(
 SELECT id FROM work_queue WHERE channel=? AND delivered IS NULL AND due<=? AND (attempts<8 OR lease IS NOT NULL) ORDER BY due,id LIMIT 1) RETURNING *`,
    lease,
    at + 60000,
    channel,
    at,
  )
  if (!job) return false
  try {
    const row =
      channel === 'sheets'
        ? db.one(
            'SELECT id,date,category,via,amount,reference FROM ledger WHERE id=?',
            job.entity,
          )
        : db.one(
            'SELECT event,entity,target,message FROM notices WHERE event=? AND archived=0',
            job.entity,
          )
    if (row) await send({ key: channel + '-' + job.event, row })
    db.run(
      'UPDATE work_queue SET delivered=?,failure=NULL,lease=NULL WHERE id=? AND lease=?',
      now(),
      job.id,
      lease,
    )
  } catch {
    db.run(
      'UPDATE work_queue SET due=?,failure=?,lease=NULL WHERE id=? AND lease=?',
      at + Math.min(3600000, 30000 * 2 ** job.attempts),
      'Delivery not confirmed',
      job.id,
      lease,
    )
    console.warn('Delivery not confirmed', channel, job.id)
  }
  return true
}
export function connector(url, token, transport = fetch) {
  if (!url && !token) return null
  const dest = new URL(url)
  if (
    dest.protocol !== 'https:' ||
    dest.search ||
    dest.hash ||
    dest.username ||
    dest.password ||
    !token ||
    token.length < 32
  )
    throw Error('Invalid integration endpoint or token')
  return async (payload) => {
    const signal = AbortSignal.timeout(12000)
    let r = await transport(dest, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'manual',
      body: JSON.stringify({ ...payload, token }),
      signal,
    })
    if (r.status === 302 && dest.hostname === 'script.google.com') {
      const target = new URL(r.headers.get('location'))
      if (target.origin !== 'https://script.googleusercontent.com')
        throw Error('Unexpected redirect')
      r = await transport(target, { redirect: 'error', signal })
    }
    if (!r.ok || (await r.json()).key !== payload.key)
      throw Error('Unconfirmed delivery')
  }
}
export function jobRoutes(app, post, db, channels, scheduled) {
  app.get('/api/system', (req, res) => {
    check(['Admin', 'Owner'].includes(req.user.role), 'Access denied', 403)
    const queue = db.all(
      `SELECT channel,count(*) total,count(delivered) delivered,sum(failure IS NOT NULL) failed,max(delivered) latest FROM work_queue GROUP BY channel`,
    )
    res.json({ ...health(db, scheduled), scheduled, queue, channels })
  })
  post('retry/:id', ['Admin'], (u, b, id) => {
    check(channels.includes(id), 'Connector disabled', 409)
    const { changes } = db.run(
      'UPDATE work_queue SET attempts=0,due=0 WHERE channel=? AND failure IS NOT NULL AND lease IS NULL AND delivered IS NULL',
      id,
    )
    audit(db, actor(u), 'Retry failed deliveries · ' + changes, id)
    return { count: changes }
  })
}
export function scheduler(db, env) {
  const sheets = connector(env.SHEETS_URL, env.SHEETS_TOKEN)
  const channels = sheets ? ['sheets'] : []
  if (sheets)
    db.run(
      "INSERT OR IGNORE INTO work_queue(channel,event,entity) SELECT 'sheets',id,id FROM ledger",
    )
  if (!sheets) db.run("DELETE FROM heartbeat WHERE job='sheets'")
  const report = connector(env.ALERT_URL, env.ALERT_TOKEN)
  let running = null,
    reported = false
  async function run() {
    const prior = db.one(
      "SELECT success,checked,failure FROM heartbeat WHERE job='backup'",
    )
    if (
      (!prior?.success || localDate(prior.success) !== localDate()) &&
      (!prior?.failure || Date.now() - prior.checked > 600000)
    ) {
      try {
        await snapshot(
          db,
          env.BACKUP_DIR || 'data/backups',
          Number(env.BACKUP_KEEP || 7),
        )
        pulse(db, 'backup', true)
      } catch {
        pulse(db, 'backup', false)
        console.error(
          'Backup failed. Check storage, permissions and consistency.',
        )
      }
    }
    if (sheets) {
      const started = Date.now()
      for (let i = 0; i < 20 && Date.now() - started < 30000; i++) {
        if (!(await deliver(db, 'sheets', sheets))) break
      }
      pulse(
        db,
        'sheets',
        !db.one(
          "SELECT 1 FROM work_queue WHERE channel='sheets' AND failure IS NOT NULL",
        ),
      )
    }
    const bad = !health(db, true).ok
    if (report && reported !== bad) {
      await report({
        key: 'health-' + Date.now(),
        status: bad ? 'degraded' : 'recovered',
      })
      reported = bad
    }
  }
  return {
    channels,
    tick() {
      if (!running)
        running = run()
          .catch(() => console.error('Background job or alert failed'))
          .finally(() => {
            running = null
          })
      return running
    },
    wait: () => running,
  }
}
