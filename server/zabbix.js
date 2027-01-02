import { readFileSync } from 'node:fs'
import {
  deviceFields,
  deviceInfo,
  validateInventory,
  extraItems,
  demoInventory,
} from './infrastructure.js'
import { z } from 'zod'
import { line, check } from './core.js'
const item = z.string().regex(/^[1-9]\d{0,19}$/)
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
    z.strictObject({
      ...deviceFields,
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
  if (
    !env.ZABBIX_URL &&
    !env.ZABBIX_TOKEN &&
    !env.ZABBIX_ROUTERS &&
    !env.ZABBIX_INVENTORY_FILE
  )
    return null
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
    if (env.ZABBIX_ROUTERS && env.ZABBIX_INVENTORY_FILE) throw Error()
    const file = env.ZABBIX_INVENTORY_FILE
    const raw = file ? readFileSync(file, 'utf8') : env.ZABBIX_ROUTERS
    if (raw.length > 4000000) throw Error()
    routers = mapping.parse(JSON.parse(raw))
  } catch {
    throw Error('Check ZABBIX_ROUTERS or ZABBIX_INVENTORY_FILE (use only one)')
  }
  check(
    new Set(routers.map((r) => r.name)).size === routers.length,
    'Router names must be unique',
    422,
  )
  const used = validateInventory(routers)
  for (const r of routers) {
    const ids = [
      r.uptime,
      r.rx,
      r.tx,
      ...coreKeys.map((k) => r[k]).filter(Boolean),
    ]
    check(
      new Set(ids).size === ids.length && !ids.some((id) => used.has(id)),
      'Use a different item for each metric',
      422,
    )
    for (const id of ids) used.add(id)
  }
  return { url: url.href, token: env.ZABBIX_TOKEN, routers }
}

// Restrict reads to explicit item IDs. Values are uptime seconds and rates in bits/s.
async function queryItems(config, send, metadata = false) {
  const details =
    metadata ||
    config.routers.some((r) => r.hostid || coreKeys.some((k) => r[k]))
  const itemids = [
    ...new Set(
      config.routers.flatMap((r) => [
        r.uptime,
        r.rx,
        r.tx,
        ...extraItems(r),
        ...coreKeys.map((k) => r[k]).filter(Boolean),
      ]),
    ),
  ]
  const index = new Map()
  const signal = AbortSignal.timeout(30000)
  for (let offset = 0; offset < itemids.length; offset += 500) {
    const batch = itemids.slice(offset, offset + 500)
    const response = await send(config.url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + config.token,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'item.get',
        params: {
          itemids: batch,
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
    const requested = new Set(batch)
    for (const i of result.result)
      if (requested.has(String(i.itemid))) index.set(String(i.itemid), i)
  }
  return index
}

// Opt-in commissioning check. Never persist samples or print device identifiers.
export async function inspectMapping(config, send = fetch, now = Date.now()) {
  const index = await queryItems(config, send, true)
  const values = decodeRows(config, index, now)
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
    const row = values[i]
    if (r.availability && !row.availability)
      problems.push('Invalid availability metric')
    for (const p of row.ports || []) {
      if (p.status === null) problems.push('Invalid PON status')
      if (p.onus.some((o) => !o.status || o.optical === null))
        problems.push('Check ONU host, units, values or sample age')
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
function decodeRows(config, index, now = Date.now()) {
  return config.routers.map((r) => {
    const entries = [r.uptime, r.rx, r.tx].map((id) => index.get(id))
    const validItem = (i) =>
      i &&
      String(i.status) === '0' &&
      String(i.state) === '0' &&
      Number(i.lastclock) > 0 &&
      Number(i.lastclock) <= now / 1000 + 30 &&
      (typeof i.lastvalue === 'number' ||
        (typeof i.lastvalue === 'string' && i.lastvalue.trim() !== '')) &&
      Number.isFinite(+i.lastvalue) &&
      +i.lastvalue >= 0
    const metrics = coreKeys.filter((k) => r[k])
    const base = {
      name: r.name,
      site: r.site,
      ...deviceInfo(r, index, now),
      ...(metrics.length ? { metrics } : {}),
    }
    if (
      r.hostid &&
      entries.some(
        (i, n) =>
          !i ||
          String(i.hostid) !== r.hostid ||
          !['0', '3'].includes(String(i.value_type)) ||
          !(n === 0 ? ['s', 'uptime'] : ['bps', 'bit/s', 'b/s']).includes(
            i.units,
          ),
      )
    )
      return { ...base, sampled: null }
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
    ? demoInventory()
    : config
      ? decodeRows(config, new Map())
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
