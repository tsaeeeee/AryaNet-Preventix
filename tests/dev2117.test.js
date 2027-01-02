import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import {
  mkdtempSync,
  rmSync,
  readdirSync,
  chmodSync,
  readFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { spawnSync } from 'node:child_process'
import { request } from 'node:https'
import { database } from '../server/core.js'
import { initializeDemo, openDemo } from '../server/dev2117.js'

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'preventix-demo-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const names = ['admin', 'sales', 'teknisi', 'finance', 'nocc', 'customer']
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

test('2117 seeds once, scopes all six staff and customer logins, preserves edits and revokes sessions on restart', async (t) => {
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
      let login = await fetch(route + 'login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-preventix': '1' },
        body: JSON.stringify({ email, password }),
      })
      if (email === 'customer@demo.test') {
        assert.equal(login.status, 202)
        assert.equal(login.headers.get('set-cookie'), null)
        const { challenge, simulation } = await login.json()
        login = await fetch(route + 'login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-preventix': '1' },
          body: JSON.stringify({ email, password, challenge, otp: simulation }),
        })
      }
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
          [...new Set(state.routers.map((r) => r.site))],
          ['North POP'],
        )
        assert.ok(state.customers.every((c) => c.area === 'Sawojajar'))
      }
    }
    assert.equal(db.one('SELECT count(*) n FROM sessions').n, 6)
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

test('direct demo only permits its client over HTTPS and keeps a secure session', async (t) => {
  const dir = folder(t)
  const directory = folder(t)
  const host = '127.0.0.1',
    client = '127.0.0.1'
  const output = spawnSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:prime256v1',
      '-nodes',
      '-keyout',
      'server.key',
      '-out',
      'server.crt',
      '-days',
      '1',
      '-subj',
      '/CN=' + host,
      '-addext',
      'subjectAltName=IP:' + host,
      '-addext',
      'basicConstraints=critical,CA:FALSE',
      '-addext',
      'extendedKeyUsage=serverAuth',
    ],
    { cwd: directory },
  )
  // The production image doesn't require the OpenSSL CLI used on the dev VM.
  if (output.error?.code === 'ENOENT') return t.skip('OpenSSL CLI unavailable')
  assert.equal(output.status, 0)
  await initializeDemo(dir, input)
  const options = { host, client, directory }
  assert.throws(
    () => openDemo(dir, { ...options, host: '10.11.12.13' }),
    /certificate/,
  )
  assert.throws(() => openDemo(dir, { ...options, client: '0.0.0.0' }), /IPv4/)
  for (const port of ['0', '65536', '080', '443:443', 'wrong'])
    assert.throws(() => openDemo(dir, { ...options, port }), /TCP port/)
  const privateKey = join(directory, 'server.key')
  chmodSync(privateKey, 0o644)
  assert.throws(() => openDemo(dir, options), /owner-only/)
  chmodSync(privateKey, 0o600)
  const { https, db } = openDemo(dir, options)
  t.after(() => {
    https.close()
    db.close()
  })
  https.listen(0, host)
  await once(https, 'listening')
  const ca = readFileSync(join(directory, 'server.crt'))
  const call = (
    path,
    { headers = {}, source = client, payload, server = https } = {},
  ) =>
    new Promise((resolve, reject) => {
      const req = request(
        {
          hostname: host,
          port: server.address().port,
          method: payload ? 'POST' : 'GET',
          path: '/api/' + path,
          ca,
          localAddress: source,
          agent: false,
          headers: {
            host: host + ':18443',
            'Content-Type': 'application/json',
            'X-Preventix': '1',
            ...headers,
          },
        },
        (res) => {
          let data = ''
          res.on('data', (chunk) => (data += chunk))
          res.on('end', () =>
            resolve({ status: res.statusCode, headers: res.headers, data }),
          )
        },
      )
      req.on('error', reject)
      req.end(payload && JSON.stringify(payload))
    })
  assert.equal((await call('auth-info')).status, 200)
  assert.equal((await call('state')).status, 401)
  assert.equal(
    (await call('state', { headers: { host: '127.0.0.1:19999' } })).status,
    403,
  )
  assert.equal(
    (await call('state', { headers: { origin: 'https://wrong.test' } })).status,
    403,
  )
  if (process.platform === 'linux')
    assert.equal(
      (
        await call('auth-info', {
          source: '127.0.0.2',
          headers: { 'x-forwarded-for': client },
        })
      ).status,
      403,
    )
  const [email, password] = credentials[4]
  const login = await call('login', {
    payload: { email, password },
    headers: { origin: 'https://' + host + ':18443' },
  })
  assert.equal(login.status, 200)
  const cookie = login.headers['set-cookie'][0]
  for (const flag of ['HttpOnly', 'Secure', 'SameSite=Strict'])
    assert.ok(cookie.includes(flag))
  const state = await call('state', {
    headers: { cookie: cookie.split(';')[0] },
  })
  assert.equal(state.status, 200)
  assert.equal(JSON.parse(state.data).me.role, 'NOCC')
  assert.equal(JSON.parse(state.data).sandbox, false)

  for (const port of ['22991', '443']) {
    const mapped = openDemo(dir, { ...options, port })
    const server = mapped.https
    try {
      server.listen(0, host)
      await once(server, 'listening')
      const authority = port === '443' ? host : host + ':' + port
      const headers = { host: authority, origin: 'https://' + authority }
      assert.equal((await call('auth-info', { server })).status, 403)
      assert.equal(
        (
          await call('auth-info', {
            server,
            headers: { ...headers, origin: 'https://' + host + ':18443' },
          })
        ).status,
        403,
      )
      const result = await call('login', {
        server,
        headers,
        payload: { email, password },
      })
      assert.equal(result.status, 200)
      assert.ok(result.headers['set-cookie'][0].includes('Secure'))
    } finally {
      server.close()
      mapped.db.close()
    }
  }
})

test('Retiring the old demo reviewer preserves references and removes login and payroll privileges', async (t) => {
  const { addUser } = await import('../server/core.js')
  const dir = folder(t)
  await initializeDemo(dir, input)
  const legacy = database(join(dir, 'synthetic.sqlite'))
  const id = await addUser(legacy, {
    name: 'Old reviewer',
    email: 'checker@demo.test',
    role: 'Finance',
    password: randomBytes(16).toString('hex'),
  })
  legacy.run('INSERT INTO payroll_access VALUES(?)', id)
  legacy.run(
    'UPDATE ledger_review SET maker=4,checker=? WHERE entry=(SELECT entry FROM ledger_review LIMIT 1)',
    id,
  )
  legacy.close()
  const { db } = openDemo(dir)
  try {
    assert.equal(db.one('SELECT enabled FROM users WHERE id=?', id).enabled, 0)
    assert.ok(db.one('SELECT 1 FROM retired_demo_accounts WHERE uid=?', id))
    assert.ok(!db.one('SELECT 1 FROM payroll_access WHERE uid=?', id))
    assert.ok(db.one('SELECT 1 FROM ledger_review WHERE checker=?', id))
    assert.deepEqual(db.all('PRAGMA foreign_key_check'), [])
  } finally {
    db.close()
  }
})
