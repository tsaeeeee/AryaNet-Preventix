import { labelFor } from '../server/labels.js'
export { labelFor, choices } from '../server/labels.js'
export const transactions = (n) =>
  n + (n === 1 ? ' transaction' : ' transactions')
export const rp = (n) => 'Rp' + Number(n).toLocaleString('id-ID')
export const sum = (rows, k = 'amount') => rows.reduce((n, r) => n + r[k], 0)
export const fmt = (t, time = false) =>
  t
    ? new Date(t).toLocaleString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'Asia/Jakarta',
        ...(time ? { hour: '2-digit', minute: '2-digit' } : {}),
      })
    : '—'
export const month = (p) =>
  new Date(p + '-01T00:00:00Z').toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  })
export const duration = (n) =>
  n == null
    ? '—'
    : Math.floor(n / 86400) +
      'd ' +
      Math.floor((n % 86400) / 3600) +
      'h ' +
      Math.floor((n % 3600) / 60) +
      'm'
export const initials = (s) =>
  s
    .split(' ')
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase()
export function tone(s) {
  const label = labelFor(s)
  if (
    [
      'Paid',
      'Active',
      'Online',
      'Normal',
      'Completed',
      'Reconciled',
      'Cash in',
      'Current',
    ].includes(label)
  )
    return 'green'
  if (
    [
      'Overdue',
      'Offline',
      'LOS',
      'Critical',
      'High',
      'Cash out',
      'Suspended',
      'Inactive',
    ].includes(label)
  )
    return 'red'
  if (
    [
      'Payment promised',
      'In progress',
      'Carried forward',
      'New',
      'Pending installation',
      'Simulation',
    ].includes(label)
  )
    return 'blue'
  return 'gold'
}
export async function api(path, body) {
  const r = await fetch(
    '/api/' + path,
    body === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Preventix': '1' },
          body: JSON.stringify(body),
        },
  )
  const o = await r.json()
  if (!r.ok)
    throw Object.assign(
      new Error(o.error || 'Something went wrong. Please try again.'),
      {
        code: r.status,
      },
    )
  return o
}
export function download(name, headers, rows) {
  const cell = (v) => {
    let t = String(v ?? '')
    if (typeof v === 'string' && /^[\s]*[=+@-]/.test(t)) t = "'" + t
    return '"' + t.replaceAll('"', '""') + '"'
  }
  const csv = [headers, ...rows].map((r) => r.map(cell).join(';')).join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(
    new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }),
  )
  a.download = name + '.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 3000)
}
