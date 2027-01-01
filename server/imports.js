import { createHash } from 'node:crypto'
import { check, line, date, money, localDate, audit } from './core.js'
import { actor, recorded } from './access.js'
import { cashEntry } from './billing.js'
import { z } from 'zod'

const hash = (v) => createHash('sha256').update(v).digest('hex')
function cells(line, sep) {
  const result = []
  let cell = '',
    quoted = false,
    ended = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (quoted) {
      if (c !== '"') cell += c
      else if (line[i + 1] === '"') {
        cell += '"'
        i++
      } else {
        quoted = false
        ended = true
      }
    } else if (c === sep) {
      result.push(cell.trim())
      cell = ''
      ended = false
    } else if (!cell && !ended && c === '"') quoted = true
    else {
      if (ended || c === '"') return []
      cell += c
    }
  }
  return quoted ? [] : [...result, cell.trim()]
}
// Historical cash entries never settle a live invoice.
export function importCash(db, u, b) {
  const csv = z
    .string()
    .max(250000)
    .parse(b.csv)
    .replace(/^\uFEFF/, '')
    .trim()
  const lines = csv.split(/\r?\n/)
  const header = lines.shift(),
    sep = header.includes(';') ? ';' : ','
  const keys = cells(header, sep).map((k) =>
    k.toUpperCase().replace(/^A\/N$/, 'ACCOUNT HOLDER OR CASHIER'),
  )
  check(
    [
      'DATE',
      'AMOUNT',
      'VIA',
      'ACCOUNT HOLDER OR CASHIER',
      'REFERENCE',
      'CATEGORY',
    ].every((k) => keys.includes(k)) && new Set(keys).size === keys.length,
    'Use the cash CSV template with a unique reference and category per row.',
    422,
  )
  check(
    lines.length > 0 && lines.length <= 500,
    'Import between 1 and 500 rows',
    422,
  )
  const refs = new Set(),
    closed = new Set(
      db.all('SELECT period FROM closed_months').map((r) => r.period),
    )
  const rows = lines.map((s, i) => {
    const values = cells(s, sep),
      data = Object.fromEntries(keys.map((k, n) => [k, values[n] || '']))
    const p = {
      date: data.DATE,
      amount: Number(data.AMOUNT),
      via: data.VIA,
      account: data['ACCOUNT HOLDER OR CASHIER'],
      category: data.CATEGORY,
      reference: data.REFERENCE,
      source: data.NAME || '',
      area: data.AREA || '',
    }
    let issue = ''
    const key = p.reference.toLowerCase()
    if (values.length !== keys.length) issue = 'Invalid CSV columns'
    else if (!date.safeParse(p.date).success || p.date > localDate())
      issue = 'Invalid date'
    else if (closed.has(p.date.slice(0, 7))) issue = 'Month closed'
    else if (
      !/^-?\d+$/.test(data.AMOUNT) ||
      !money.safeParse(Math.abs(p.amount)).success
    )
      issue = 'Invalid signed IDR amount'
    else if (!['BCA', 'BCA QRIS', 'Mandiri', 'Cash'].includes(p.via))
      issue = 'Unsupported channel'
    else if (
      ![
        p.account,
        p.category,
        p.reference,
        p.source || '-',
        p.area || '-',
      ].every((v) => line.safeParse(v).success)
    )
      issue = 'Missing or long field'
    else if (data.INVOICE) issue = 'Invoice settlement requires reconciliation'
    else if (
      refs.has(key) ||
      db.one(
        'SELECT 1 FROM ledger WHERE reference=? UNION ALL SELECT 1 FROM transfers WHERE reference=?',
        p.reference,
        p.reference,
      )
    )
      issue = 'Duplicate reference'
    refs.add(key)
    return { ...p, row: i + 2, issue }
  })
  const token = hash(JSON.stringify([u.id, csv, rows]))
  const valid = rows.every((r) => !r.issue)
  const net = rows.reduce((s, r) => s + (r.issue ? 0 : r.amount), 0)
  if (!b.commit) return { rows, token, valid, net }
  check(
    valid && b.commit === token,
    'Data changed or invalid. Preview again.',
    409,
  )
  for (const r of rows) {
    const { id } = recorded(
      db,
      u,
      cashEntry(db, actor(u), {
        ...r,
        amount: Math.abs(r.amount),
        direction: r.amount < 0 ? 'Keluar' : 'Masuk',
      }),
    )
    db.run('INSERT INTO cash_imports VALUES(?,?,?)', id, r.source, r.area)
  }
  audit(db, actor(u), 'Imported cash rows · ' + rows.length, token)
  return { count: rows.length, net }
}
