import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  choices,
  duration,
  fmt,
  labelFor,
  month,
  rp,
  tone,
} from '../src/format.js'
import { pages, view } from '../src/views.js'

test('navigation for each role has valid rows, allowed pages and empty states', () => {
  const lists = [
    'customers',
    'invoices',
    'ledger',
    'users',
    'tickets',
    'metrics',
    'reports',
    'sales',
    'notices',
    'audit',
    'routers',
  ]
  const empty = Object.fromEntries(lists.map((k) => [k, []]))
  assert.equal(new Set(pages.map(([id]) => id)).size, pages.length)
  for (const [id, title, icon, roles, group, action, kind] of pages) {
    assert.ok(
      Array.isArray(roles) &&
        roles.length &&
        roles.every((r) =>
          [
            'Admin',
            'Finance',
            'Sales',
            'Customer',
            'Teknisi',
            'NOCC',
            'Owner',
            'Partner',
          ].includes(r),
        ),
      title,
    )
    assert.ok(group && icon && !!action === !!kind)
    for (const role of roles)
      if (id !== 'Dashboard') {
        const result = view({ ...empty, me: { role } }, id)
        assert.deepEqual(result.rows, [])
        assert.ok(result.columns.length)
      }
  }
})

test('English select labels preserve stored values and local time and currency', () => {
  assert.deepEqual(choices(['Teknisi', 'Verifikasi', 'Keluar']), [
    { title: 'Technician', value: 'Teknisi' },
    { title: 'Awaiting review', value: 'Verifikasi' },
    { title: 'Cash out', value: 'Keluar' },
  ])
  assert.equal(month('2026-12'), 'December 2026')
  assert.match(fmt('2026-11-30T17:00:00Z', true), /^1 Dec 2026.*00:00$/)
  assert.equal(duration(90060), '1d 1h 1m')
  assert.equal(rp(175000), 'Rp175.000')
  assert.equal(tone('Terlambat'), tone('Overdue'))
  assert.equal(labelFor('BCA QRIS'), 'BCA QRIS')
})
test('Customers, support staff and Finance see English states while source records stay intact', () => {
  const me = { role: 'Finance' }
  const customers = [
    {
      id: 'ARY-1',
      name: 'Janji',
      area: 'Utara',
      plan: 'Rumah',
      state: 'Pemasangan',
      price: 125000,
    },
  ]
  const tickets = [
    {
      id: 'PSB-1',
      kind: 'PSB',
      customer: 'ARY-1',
      priority: 'Tinggi',
      status: 'Diproses',
    },
  ]
  const invoices = [
    {
      id: 'INV-1',
      period: '2026-12',
      customer: 'ARY-1',
      plan: 'Rumah',
      name: 'Janji',
      price: 125000,
      status: 'Janji',
    },
  ]
  const state = { me, customers, tickets, invoices, users: [] }
  const client = view(state, 'Customers').rows[0]
  assert.equal(client.status, 'Pending installation')
  assert.equal(client.cells[0][0], 'Janji')
  assert.equal(client.item.state, 'Pemasangan')
  assert.equal(view(state, 'Invoices').rows[0].status, 'Payment promised')
  assert.equal(
    view({ ...state, me: { role: 'Customer' } }, 'MyTickets').rows[0].cells[1],
    'Installation',
  )
  for (const page of ['Tickets', 'Assignments']) {
    const job = view(
      { ...state, me: { role: page === 'Tickets' ? 'NOCC' : 'Teknisi' } },
      page,
    ).rows[0]
    assert.equal(job.status, 'In progress')
    assert.equal(job.cells[2], 'High')
    assert.equal(job.item.status, 'Diproses')
  }
  assert.equal(
    view(
      {
        ...state,
        me: { role: 'Admin' },
        users: [{ id: 1, name: 'A', role: 'Teknisi', enabled: 1 }],
      },
      'Accounts',
    ).rows[0].cells[2][0],
    'Technician',
  )
  assert.equal(invoices[0].status, 'Janji')
})
