import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { spawnSync } from 'node:child_process'
import { database } from '../server/core.js'
import { initializeDemo, openDemo } from '../server/dev2117.js'

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'preventix-demo-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const names = [
  'admin',
  'sales',
  'teknisi',
  'finance',
  'nocc',
  'customer',
  'checker',
]
const credentials = names.map((name) => [
  name + '@demo.test',
  randomBytes(16).toString('hex'),
])
const input = credentials.map((row) => row.join(' ')).join('\n')

test('2117 refuses real integrations, unknown databases and duplicate demo passwords', async (t) => {
  for (const env of [
    {},
    { PREVENTIX_MODE: 'uat' },
    { PREVENTIX_MODE: 'demo-2117', MIDTRANS_SANDBOX_KEY: 'forbidden' },
  ]) {
    const result = spawnSync(process.execPath, ['server/dev2117.js', 'serve'], {
      env,
      timeout: 20000,
      encoding: 'utf8',
    })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /isolated demo configuration/)
  }
  const dir = folder(t)
  await assert.rejects(
    initializeDemo(dir, input.replace(credentials[1][1], credentials[0][1])),
    /credentials/,
  )
  assert.deepEqual(readdirSync(dir), [])
  const db = database(join(dir, 'synthetic.sqlite'))
  db.close()
  assert.throws(() => openDemo(dir), /demo database/)
  await assert.rejects(initializeDemo(dir, input), /empty demo directory/)
})

test('2117 seeds once, scopes all seven logins, preserves edits and revokes sessions on restart', async (t) => {
  const dir = folder(t)
  await initializeDemo(dir, input)
  await assert.rejects(initializeDemo(dir, input), /empty demo directory/)
  const { db, app } = openDemo(dir)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const route = 'http://127.0.0.1:' + server.address().port + '/api/'
    assert.equal((await fetch(route + 'state')).status, 401)
    for (const [email, password] of credentials) {
      const login = await fetch(route + 'login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-preventix': '1' },
        body: JSON.stringify({ email, password }),
      })
      assert.equal(login.status, 200)
      const cookie = login.headers.get('set-cookie').split(';')[0]
      const state = await (
        await fetch(route + 'state', { headers: { cookie } })
      ).json()
      assert.equal(state.me.email, email)
      assert.equal(state.demo, true)
      assert.equal(state.sandbox, false)
      assert.equal(state.readOnly, false)
      if (state.me.role === 'Finance') assert.equal(state.customers.length, 96)
      if (state.me.role === 'Customer')
        assert.deepEqual(
          state.customers.map((c) => c.id),
          ['ARY-000001'],
        )
      if (state.me.role === 'NOCC') {
        assert.deepEqual(
          state.routers.map((r) => r.site),
          ['North POP'],
        )
        assert.ok(state.customers.every((c) => c.area === 'Sawojajar'))
      }
    }
    assert.equal(db.one('SELECT count(*) n FROM sessions').n, 7)
    db.run("UPDATE customers SET name='Demo edit' WHERE id='ARY-000001'")
  } finally {
    await new Promise((done) => server.close(done))
    db.close()
  }
  const next = openDemo(dir)
  try {
    assert.equal(next.db.one('SELECT count(*) n FROM sessions').n, 0)
    assert.equal(next.db.one('SELECT count(*) n FROM customers').n, 96)
    assert.equal(
      next.db.one("SELECT name FROM customers WHERE id='ARY-000001'").name,
      'Demo edit',
    )
  } finally {
    next.db.close()
  }
})
