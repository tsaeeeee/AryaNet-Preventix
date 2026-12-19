export const rp = (n) => 'Rp' + Number(n).toLocaleString('id-ID')
export const sum = (rows, k = 'amount') => rows.reduce((n, r) => n + r[k], 0)
export const fmt = (t, time = false) =>
  t
    ? new Date(t).toLocaleString('id-ID', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'Asia/Jakarta',
        ...(time ? { hour: '2-digit', minute: '2-digit' } : {}),
      })
    : '—'
export const month = (p) =>
  new Date(p + '-01T00:00:00Z').toLocaleDateString('id-ID', {
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  })
export const duration = (n) =>
  n == null
    ? '—'
    : Math.floor(n / 86400) +
      'h ' +
      Math.floor((n % 86400) / 3600) +
      'j ' +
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
  if (
    [
      'Lunas',
      'Aktif',
      'Online',
      'Normal',
      'Selesai',
      'Cocok',
      'Dibayar',
      'Masuk',
      'Terkini',
    ].includes(s)
  )
    return 'green'
  if (
    [
      'Terlambat',
      'Offline',
      'LOS',
      'Kritis',
      'Tinggi',
      'Keluar',
      'Suspend',
      'Nonaktif',
    ].includes(s)
  )
    return 'red'
  if (
    [
      'Janji',
      'Diproses',
      'Carryover',
      'Baru',
      'Pemasangan',
      'Simulasi',
    ].includes(s)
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
    throw Object.assign(new Error(o.error || 'Terjadi kendala'), {
      code: r.status,
    })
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
