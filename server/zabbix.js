import { z } from 'zod'
import { line, check } from './core.js'
const item = z.string().regex(/^\d+$/)
const mapping = z
  .array(z.object({ name: line, site: line, uptime: item, rx: item, tx: item }))
  .min(1)
  .max(100)

export function parseConfig(env) {
  if (!env.ZABBIX_URL && !env.ZABBIX_TOKEN && !env.ZABBIX_ROUTERS) return null
  const url = new URL(env.ZABBIX_URL)
  check(
    url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname.endsWith('/api_jsonrpc.php'),
    'Use an HTTPS Zabbix API URL without credentials',
    422,
  )
  check(env.ZABBIX_TOKEN?.length >= 16, 'Check the Zabbix read token', 422)
  let routers
  try {
    routers = mapping.parse(JSON.parse(env.ZABBIX_ROUTERS))
  } catch {
    throw Error('Check the ZABBIX_ROUTERS mapping')
  }
  check(
    new Set(routers.map((r) => r.name)).size === routers.length,
    'Router names must be unique',
    422,
  )
  return { url: url.href, token: env.ZABBIX_TOKEN, routers }
}

// Restrict reads to explicit item IDs. Values are uptime seconds and rates in bits/s.
export async function readRouters(config, send = fetch) {
  const itemids = [
    ...new Set(config.routers.flatMap((r) => [r.uptime, r.rx, r.tx])),
  ]
  const response = await send(config.url, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + config.token,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'item.get',
      params: {
        itemids,
        output: ['itemid', 'lastvalue', 'lastclock', 'state', 'status'],
        monitored: true,
      },
    }),
  })
  check(response.ok, 'Zabbix is not responding', 502)
  const result = await response.json()
  check(
    Array.isArray(result.result) && !result.error,
    'Zabbix data is unavailable',
    502,
  )
  const index = new Map(result.result.map((i) => [String(i.itemid), i]))
  return config.routers.map((r) => {
    const entries = [r.uptime, r.rx, r.tx].map((id) => index.get(id))
    const valid = entries.every(
      (i) =>
        i &&
        String(i.status) === '0' &&
        String(i.state) === '0' &&
        Number(i.lastclock) > 0 &&
        Number(i.lastclock) <= Date.now() / 1000 + 30 &&
        (typeof i.lastvalue === 'number' ||
          (typeof i.lastvalue === 'string' && i.lastvalue.trim() !== '')) &&
        Number.isFinite(+i.lastvalue) &&
        +i.lastvalue >= 0,
    )
    if (!valid) return { name: r.name, site: r.site, sampled: null }
    const [uptime, rx, tx] = entries.map((i) => +i.lastvalue)
    return {
      name: r.name,
      site: r.site,
      uptime,
      rx,
      tx,
      clocks: {
        uptime: +entries[0].lastclock * 1000,
        rx: +entries[1].lastclock * 1000,
        tx: +entries[2].lastclock * 1000,
      },
      sampled: new Date(
        Math.min(...entries.map((i) => Number(i.lastclock))) * 1000,
      ).toISOString(),
    }
  })
}
export function routerCache(demo, config, record = () => {}) {
  let rows = demo
    ? [
        {
          name: 'Gateway 01',
          site: 'North POP',
          uptime: 2943805,
          rx: 481000000,
          tx: 85400000,
          sampled: new Date().toISOString(),
        },
        {
          name: 'Gateway 02',
          site: 'South POP',
          uptime: 840504,
          rx: 352900000,
          tx: 65900000,
          sampled: new Date().toISOString(),
        },
      ]
    : []
  let busy = false
  return {
    rows: () => rows,
    async poll() {
      if (!config || busy) return
      busy = true
      try {
        rows = await readRouters(config)
        record(rows)
      } catch {
        console.warn(
          'Unable to read Zabbix. Check connectivity, the token and item permissions.',
        )
      } finally {
        busy = false
      }
    },
  }
}
