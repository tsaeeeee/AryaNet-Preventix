import { z } from 'zod'
import { line, check } from './core.js'
import { visibleRouters } from './access.js'

const item = z.string().regex(/^[1-9]\d{0,19}$/)
const port = z.strictObject({
  name: line,
  status: item.optional(),
  capacity: z.number().int().min(1).max(256).optional(),
  onus: z
    .array(
      z.strictObject({
        serial: line,
        customer: line.optional(),
        status: item,
        optical: item.optional(),
      }),
    )
    .max(256)
    .default([]),
})

export const deviceFields = {
  kind: z.enum(['Server', 'VM', 'Router', 'Switch', 'OLT']).optional(),
  vendor: line.optional(),
  model: line.optional(),
  parent: line.optional(),
  hostid: item.optional(),
  availability: item.optional(),
  ports: z.array(port).max(256).optional(),
}
export function extraItems(r) {
  return [
    r.availability,
    ...(r.ports || []).flatMap((p) => [
      p.status,
      ...p.onus.flatMap((o) => [o.status, o.optical]),
    ]),
  ].filter(Boolean)
}

export function validateInventory(rows) {
  const names = new Map(rows.map((r) => [r.name, r]))
  const ids = new Set(),
    serials = new Set(),
    hosts = new Set(),
    customers = new Set()
  for (const r of rows) {
    if (r.kind || r.availability || r.ports || r.parent)
      check(r.hostid, 'Specify a host ID for each typed device', 422)
    if (r.hostid) {
      check(!hosts.has(r.hostid), 'Duplicate Zabbix host', 422)
      hosts.add(r.hostid)
    }
    if (r.parent) {
      const parent = names.get(r.parent)
      check(
        r.kind === 'VM' && parent?.kind === 'Server' && parent.site === r.site,
        'VM parent must be a server at the same site',
        422,
      )
    }
    if (r.ports) check(r.kind === 'OLT', 'Only OLTs have PON ports', 422)
    const ports = new Set()
    for (const p of r.ports || []) {
      check(
        !ports.has(p.name) && (!p.capacity || p.onus.length <= p.capacity),
        'Duplicate or overfilled PON port',
        422,
      )
      ports.add(p.name)
      for (const o of p.onus) {
        const key = o.serial.toUpperCase()
        check(!serials.has(key), 'Duplicate ONU serial', 422)
        serials.add(key)
        if (o.customer) {
          check(!customers.has(o.customer), 'Duplicate service binding', 422)
          customers.add(o.customer)
        }
      }
    }
    for (const id of extraItems(r)) {
      check(!ids.has(id), 'Use a different item for each metric', 422)
      ids.add(id)
    }
  }
  return ids
}

export function deviceInfo(r, index, now = Date.now()) {
  // Only normalized, explicitly mapped values from the designated host.
  function read(key, optical = false, max = 1) {
    const i = index.get(key)
    if (
      !i ||
      String(i.hostid) !== r.hostid ||
      String(i.state) !== '0' ||
      String(i.status) !== '0' ||
      !['0', '3'].includes(String(i.value_type)) ||
      i.units !== (optical ? 'dBm' : '') ||
      !['number', 'string'].includes(typeof i.lastvalue) ||
      !String(i.lastvalue).trim()
    )
      return null
    const at = Number(i.lastclock) * 1000,
      value = Number(i.lastvalue)
    if (
      !Number.isSafeInteger(at) ||
      at > now + 30000 ||
      at < now - 300000 ||
      !Number.isFinite(value) ||
      (optical
        ? value < -100 || value > 30
        : !Number.isInteger(value) || value < 0 || value > max)
    )
      return null
    return { at, value }
  }
  const { kind, vendor, model, parent } = r
  return {
    kind: kind || 'Router',
    vendor,
    model,
    parent,
    ...(r.availability ? { availability: read(r.availability) } : {}),
    ...(r.ports
      ? {
          ports: r.ports.map((p) => ({
            name: p.name,
            capacity: p.capacity,
            ...(p.status ? { status: read(p.status) } : {}),
            onus: p.onus.map((o) => ({
              serial: o.serial,
              customer: o.customer,
              status: read(o.status, false, 2),
              ...(o.optical ? { optical: read(o.optical, true) } : {}),
            })),
          })),
        }
      : {}),
  }
}

const querySchema = z.strictObject({
  device: line.optional(),
  port: line.optional(),
})
const fresh = (stamp, now) => stamp >= now - 300000 && stamp <= now + 30000
function state(m, now, labels) {
  return m && fresh(m.at, now) ? labels[m.value] : 'Unknown'
}
const counts = () => ({ total: 0, online: 0, offline: 0, los: 0, unknown: 0 })
export function infrastructure(
  db,
  user,
  query,
  routers,
  demo = false,
  now = Date.now(),
) {
  check(['Owner', 'NOCC', 'Teknisi'].includes(user.role), 'Access denied', 403)
  const { device, port } = querySchema.parse(query)
  const rows = visibleRouters(db, user, routers())
  check(
    !device || rows.some((r) => r.name === device),
    'Device unavailable',
    403,
  )
  const allowed =
    user.role === 'Owner'
      ? null
      : new Set(
          (user.role === 'NOCC'
            ? db.all('SELECT id FROM customers WHERE area=?', user.area)
            : db.all(
                'SELECT customer AS id FROM tickets WHERE technician=? AND closed IS NULL',
                user.id,
              )
          ).map((c) => c.id),
        )
  const result = { now, demo, ports: [], onus: [] }
  result.devices = rows.map((r) => {
    const { name, site, kind, vendor, model, parent, metrics } = r
    const current = fresh(Date.parse(r.sampled), now)
    const data = {
      name,
      site,
      kind: kind || 'Router',
      vendor,
      model,
      parent,
      metrics,
      sampled: r.sampled,
      status: demo
        ? 'Demo'
        : r.availability !== undefined
          ? state(r.availability, now, ['Down', 'Up'])
          : current
            ? 'Current'
            : r.sampled
              ? 'Stale'
              : 'No data',
    }
    for (const k of ['cpu', 'ram', 'disk', 'rx', 'tx', 'uptime']) {
      if (!demo && fresh(r.clocks?.[k], now)) data[k] = r[k]
    }
    if (kind !== 'OLT') return data
    const total = counts()
    let mapped = 0
    for (const p of r.ports || []) {
      const detail = counts()
      for (const o of p.onus) {
        if (
          allowed &&
          (o.customer ? !allowed.has(o.customer) : user.role === 'Teknisi')
        )
          continue
        const status = state(o.status, now, ['Offline', 'Online', 'LOS'])
        detail.total++
        detail[status.toLowerCase()]++
        if (name === device && port === p.name)
          result.onus.push({
            serial: o.serial,
            customer: o.customer,
            status,
            at: o.status?.at,
            optical: fresh(o.optical?.at, now) ? o.optical.value : null,
          })
      }
      if (user.role === 'Teknisi' && !detail.total) continue
      mapped++
      for (const key of Object.keys(total)) total[key] += detail[key]
      if (name === device)
        result.ports.push({
          name: p.name,
          status: state(p.status, now, ['Down', 'Up']),
          capacity:
            user.role !== 'Teknisi' && detail.total === p.onus.length
              ? p.capacity
              : undefined,
          ...detail,
        })
    }
    return { ...data, ports: mapped, counts: total }
  })
  check(
    !port || result.ports.some((p) => p.name === port),
    'Port unavailable',
    403,
  )
  return result
}

// Static inventory only. No customer device values or synthetic chart samples.
export function demoInventory() {
  const site = 'North POP'
  const stub = (name, kind, extra = {}) => ({
    site,
    name,
    kind,
    sampled: null,
    ...extra,
  })
  const branch = (name, ids) => ({
    name,
    capacity: 64,
    onus: ids.map((i) => ({
      serial: 'DEMO-' + String(i).padStart(4, '0'),
      customer: 'ARY-' + String(i).padStart(6, '0'),
    })),
  })
  return [
    stub('Gateway 01', 'Router'),
    stub('Compute 01', 'Server'),
    stub('Billing VM', 'VM', { parent: 'Compute 01' }),
    stub('Database VM', 'VM', { parent: 'Compute 01' }),
    stub('OLT 01', 'OLT', {
      ports: [branch('PON 1/1', [1, 6, 11, 91]), branch('PON 1/2', [16, 21])],
    }),
    stub('OLT 02', 'OLT', { ports: [branch('PON 1/1', [26, 31, 36])] }),
    stub('Gateway 02', 'Router', { site: 'South POP' }),
    stub('OLT 03', 'OLT', {
      site: 'South POP',
      ports: [branch('PON 1/1', [2, 7])],
    }),
  ]
}
