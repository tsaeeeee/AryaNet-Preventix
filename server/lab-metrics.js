// Opt-in, aggregate counters from the 2117 VM only. No inventory or process data.
import { readFileSync, statfsSync } from 'node:fs'
import { visibleRouters } from './access.js'
import { check } from './core.js'

const num = (x) => (Number.isFinite(x) && x >= 0 ? x : null)
const percent = (used, total) =>
  total > 0 && used >= 0 && used <= total ? (100 * used) / total : null
export function reading(read, disk, at, previous) {
  const stat = read('stat')
  const ticks = stat.split('\n')[0].trim().split(/\s+/).slice(1, 9).map(Number)
  const total = ticks.reduce((n, v) => n + v, 0)
  const idle = ticks[3] + ticks[4]
  const mem = Object.fromEntries(
    Array.from(
      read('meminfo').matchAll(
        /^(MemTotal|MemAvailable|SwapTotal|SwapFree):\s+(\d+) kB/gm,
      ),
      (m) => [m[1], Number(m[2]) * 1024],
    ),
  )
  const load = read('loadavg').trim().split(/\s+/).slice(0, 3).map(parseFloat)
  const counter = (key) => {
    const v = read(key).trim()
    return /^\d+$/.test(v) ? Number(v) : null
  }
  const pulse = counter('pulse')
  const raw = { at, total, idle, rx: counter('rx'), tx: counter('tx') }
  const elapsed = at - previous?.at
  const continuous = elapsed > 0 && elapsed < 45000
  const rate = (k) =>
    continuous && raw[k] != null && previous[k] != null
      ? num(((raw[k] - previous[k]) * 8000) / elapsed)
      : null
  const delta = total - previous?.total
  return {
    raw,
    point: {
      at,
      cpu: continuous ? percent(delta - (idle - previous.idle), delta) : null,
      cores: stat.match(/^cpu\d+\s/gm)?.length ?? null,
      load1: num(load[0]),
      load5: num(load[1]),
      load15: num(load[2]),
      ram: num(mem.MemTotal - mem.MemAvailable),
      ramTotal: num(mem.MemTotal),
      swap: num(mem.SwapTotal - mem.SwapFree),
      swapTotal: num(mem.SwapTotal),
      disk: num((disk.blocks - disk.bfree) * disk.bsize),
      diskTotal: num(disk.blocks * disk.bsize),
      uptime: num(parseFloat(read('uptime'))),
      rx: rate('rx'),
      tx: rate('tx'),
      pulse: pulse && pulse * 1000 <= at + 5000 ? pulse * 1000 : null,
    },
  }
}
export function labMetrics(dir, data) {
  let raw,
    history = []
  const read = (k) => {
    try {
      return readFileSync(dir + '/' + k, 'utf8')
    } catch {
      return ''
    }
  }
  function collect() {
    try {
      const at = Date.now()
      const r = reading(read, statfsSync(data), at, raw)
      if (
        !r.point.cores ||
        !r.point.ramTotal ||
        !r.point.diskTotal ||
        !r.point.uptime
      ) {
        raw = null
        return
      }
      raw = r.raw
      history.push(r.point)
      while (history.length > 5761 || history[0]?.at < at - 86400000)
        history.shift()
    } catch {
      raw = null
    }
  }
  collect()
  const timer = setInterval(collect, 15000)
  timer.unref()
  return { rows: () => history, stop: () => clearInterval(timer) }
}

export function vmSeries(db, user, minutes, lab, at = Date.now()) {
  check(['Owner', 'NOCC', 'Teknisi'].includes(user.role), 'Access denied', 403)
  check(
    ['15', '60', '360', '1440'].includes(minutes),
    'Invalid time range',
    422,
  )
  const start = at - Number(minutes) * 60000
  const response = { now: at, start, enabled: false, rows: [] }
  if (!lab || !visibleRouters(db, user, [{ site: 'North POP' }]).length)
    return response
  const rows = lab.rows().filter((p) => p.at >= start && p.at <= at)
  // Keep at most one most recent sample per time bucket for long views.
  const bucket =
    Number(minutes) <= 60 ? 15000 : Number(minutes) === 360 ? 60000 : 240000
  const buckets = new Map()
  for (const p of rows) buckets.set(Math.floor(p.at / bucket), p)
  return { ...response, enabled: true, rows: [...buckets.values()], bucket }
}
