import { z } from 'zod'
import { line, check } from './core.js'
const item = z.string().regex(/^\d+$/)
export const coreKeys = [
  'cpu',
  'load1',
  'load5',
  'load15',
  'ram',
  'swap',
  'disk',
]
const extra = Object.fromEntries(coreKeys.map((k) => [k, item.optional()]))
const mapping = z
  .array(
    z.object({
      name: line,
      site: line,
      uptime: item,
      rx: item,
      tx: item,
      ...extra,
    }),
  )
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
  for (const r of routers) {
    const ids = [
      r.uptime,
      r.rx,
      r.tx,
      ...coreKeys.map((k) => r[k]).filter(Boolean),
    ]
    check(
      new Set(ids).size === ids.length,
      'Use a different item for each metric',
      422,
    )
  }
  return { url: url.href, token: env.ZABBIX_TOKEN, routers }
}

// Restrict reads to explicit item IDs. Values are uptime seconds and rates in bits/s.
async function queryItems(config, send, metadata = false) {
  const details =
    metadata || config.routers.some((r) => coreKeys.some((k) => r[k]))
  const itemids = [
    ...new Set(
      config.routers.flatMap((r) => [
        r.uptime,
        r.rx,
        r.tx,
        ...coreKeys.map((k) => r[k]).filter(Boolean),
      ]),
    ),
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
        output: [
          'itemid',
          'lastvalue',
          'lastclock',
          'state',
          'status',
          ...(details ? ['hostid', 'units', 'value_type'] : []),
        ],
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
  return new Map(result.result.map((i) => [String(i.itemid), i]))
}

// Opt-in commissioning check. Never persist samples or print device identifiers.
export async function inspectMapping(config, send = fetch, now = Date.now()) {
  const index = await queryItems(config, send, true)
  const values = decodeRows(config, index)
  return config.routers.map((r, i) => {
    const problems = []
    const keys = ['uptime', 'rx', 'tx']
    const items = keys.map((k) => index.get(r[k]))
    if (new Set(keys.map((k) => r[k])).size !== 3)
      problems.push('Duplicate item ID')
    if (!values[i].sampled)
      problems.push('Missing, disabled, unsupported or invalid sample')
    if (
      !items[0]?.hostid ||
      items.some((item) => item?.hostid !== items[0].hostid)
    )
      problems.push('Cannot confirm one host for this mapping')
    for (const k of coreKeys)
      if (r[k]) {
        const age = Math.floor(now / 1000) - Number(index.get(r[k])?.lastclock)
        if (values[i][k] == null || age > 300 || age < -30)
          problems.push(k + ': check host, numeric value, units and sample age')
      }
    const ages = {}
    for (const [n, key] of keys.entries()) {
      const item = items[n]
      if (!item) continue
      const unit = key === 'uptime' ? ['s', 'uptime'] : ['bps', 'bit/s', 'b/s']
      if (
        !unit.includes(item.units) ||
        !['0', '3'].includes(String(item.value_type))
      )
        problems.push(key + ': check numeric type and units')
      const age = Math.floor(now / 1000) - Number(item.lastclock)
      if (!Number.isSafeInteger(age) || age > 300 || age < -30)
        problems.push(key + ': check clock or stale sample')
      else ages[key] = age
    }
    return { router: i + 1, ages, problems }
  })
}

export async function readRouters(config, send = fetch) {
  return decodeRows(config, await queryItems(config, send))
}
function decodeRows(config, index) {
  return config.routers.map((r) => {
    const entries = [r.uptime, r.rx, r.tx].map((id) => index.get(id))
    const validItem = (i) =>
      i &&
      String(i.status) === '0' &&
      String(i.state) === '0' &&
      Number(i.lastclock) > 0 &&
      Number(i.lastclock) <= Date.now() / 1000 + 30 &&
      (typeof i.lastvalue === 'number' ||
        (typeof i.lastvalue === 'string' && i.lastvalue.trim() !== '')) &&
      Number.isFinite(+i.lastvalue) &&
      +i.lastvalue >= 0
    const metrics = coreKeys.filter((k) => r[k])
    const base = {
      name: r.name,
      site: r.site,
      ...(metrics.length ? { metrics } : {}),
    }
    if (!entries.every(validItem)) return { ...base, sampled: null }
    const readings = {},
      clocks = {}
    if (metrics.length) {
      const host = entries[0].hostid
      const same = host && entries.every((i) => i.hostid === host)
      if (!same) return { ...base, sampled: null }
      for (const key of metrics) {
        const i = index.get(r[key])
        if (
          !validItem(i) ||
          i.hostid !== host ||
          !['0', '3'].includes(String(i.value_type))
        )
          continue
        if (
          key.startsWith('load')
            ? i.units !== ''
            : i.units !== '%' || Number(i.lastvalue) > 100
        )
          continue
        readings[key] = Number(i.lastvalue)
        clocks[key] = Number(i.lastclock) * 1000
      }
    }
    const [uptime, rx, tx] = entries.map((i) => +i.lastvalue)
    return {
      ...base,
      ...readings,
      uptime,
      rx,
      tx,
      clocks: {
        ...clocks,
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
