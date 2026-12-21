import { test } from 'node:test'
import assert from 'node:assert/strict'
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
          ['Admin', 'Finance', 'Sales', 'Customer', 'Teknisi', 'NOCC'].includes(
            r,
          ),
        ),
      title,
    )
    assert.ok(group && icon && !!action === !!kind)
    for (const role of roles)
      if (id !== 'Ringkasan') {
        const result = view({ ...empty, me: { role } }, id)
        assert.deepEqual(result.rows, [])
        assert.ok(result.columns.length)
      }
  }
})
