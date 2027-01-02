import { coreKeys } from './zabbix.js'
import { z } from 'zod'
import { check, line } from './core.js'
import { visibleRouters } from './access.js'

const day = 86400000
const slot = (at) => Math.floor(at / 60000)
export function prune(db, time = Date.now()) {
  db.run('DELETE FROM service_samples WHERE at<?', time - day)
  db.run('DELETE FROM core_samples WHERE at<?', time - day)
  db.run('DELETE FROM router_samples WHERE at<?', time - day)
}
export function recordService(db, m, source) {
  // Isolated 2117 has no scheduled collector. Prune on manual submissions too.
  if (source === 'field') prune(db)
  const at = Date.parse(m.sampled)
  if (at < Date.now() - day) return
  db.run(
    `INSERT INTO service_samples VALUES(?,?,?,?,?,?,?,?,?,?,?)
 ON CONFLICT(customer,source,slot) DO UPDATE SET at=excluded.at,rx=excluded.rx,temp=excluded.temp,
 ppp=excluded.ppp,optic=excluded.optic,deviceUptime=excluded.deviceUptime,sessionUptime=excluded.sessionUptime,
 maintenance=excluded.maintenance WHERE excluded.at>at`,
    m.customer,
    source,
    slot(at),
    at,
    m.rx ?? null,
    m.temp ?? null,
    m.ppp,
    m.optic,
    m.deviceUptime,
    m.sessionUptime,
    +m.maintenance,
  )
}
export function recordRouters(db, rows) {
  db.tx(() => {
    const time = Date.now()
    for (const r of rows) {
      for (const kind of ['rx', 'tx', 'uptime', ...coreKeys]) {
        const at = r.clocks?.[kind]
        if (
          !Number.isFinite(at) ||
          at < time - day ||
          at > time + 30000 ||
          !Number.isFinite(r[kind]) ||
          r[kind] < 0
        )
          continue
        db.run(
          `INSERT INTO ${coreKeys.includes(kind) ? 'core_samples' : 'router_samples'} VALUES(?,?,?,?,?,?)
      ON CONFLICT(site,name,kind,slot) DO UPDATE SET at=excluded.at,value=excluded.value WHERE excluded.at>at`,
          r.site,
          r.name,
          kind,
          slot(at),
          at,
          r[kind],
        )
      }
    }
  })
}
const selection = z.object({
  source: z.enum(['collector', 'field', 'zabbix']),
  target: line,
  minutes: z.enum(['15', '60', '360', '1440']),
})
export function samples(db, u, query, routers, demo = false) {
  check(['NOCC', 'Teknisi', 'Owner'].includes(u.role), 'Access denied', 403)
  const { source, target, minutes } = selection.parse(query)
  const now = Date.now(),
    start = now - Number(minutes) * 60000
  const response = { now, source, target, start, demo, rows: [] }
  if (source === 'zabbix') {
    const router = check(
      visibleRouters(db, u, routers()).find((r) => r.name === target),
      'This device is outside your assignment',
      403,
    )
    if (!demo) {
      response.rows = db.all(
        `SELECT kind,at,value FROM router_samples WHERE site=? AND name=? AND at BETWEEN ? AND ? ORDER BY at`,
        router.site,
        target,
        start,
        now,
      )
      if (router.metrics?.length) {
        const core = db.all(
          'SELECT kind,at,value FROM core_samples WHERE site=? AND name=? AND at BETWEEN ? AND ? ORDER BY at',
          router.site,
          target,
          start,
          now,
        )
        response.rows.push(
          ...core.filter((r) => router.metrics.includes(r.kind)),
        )
        response.rows.sort((a, b) => a.at - b.at)
      }
    }
  } else {
    const c = check(
      db.one('SELECT area FROM customers WHERE id=?', target),
      'Service unavailable',
      403,
    )
    if (u.role === 'NOCC') check(u.area === c.area, 'Service unavailable', 403)
    if (u.role === 'Teknisi')
      check(
        db.one(
          'SELECT 1 FROM tickets WHERE customer=? AND technician=? AND closed IS NULL',
          target,
          u.id,
        ),
        'Service unavailable',
        403,
      )
    if (!demo || source === 'field')
      response.rows = db.all(
        `SELECT at,rx,temp,ppp,optic,maintenance,sessionUptime,deviceUptime FROM service_samples WHERE customer=? AND source=? AND slot>=? AND at BETWEEN ? AND ? ORDER BY at`,
        target,
        source,
        slot(start),
        start,
        now,
      )
  }
  return response
}
