import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { database } from '../server/core.js'

async function boot(cwd, mode) {
  const app = spawn(
    process.execPath,
    [fileURLToPath(new URL('../server/start.js', import.meta.url))],
    {
      cwd,
      env: { PORT: '0', ...(mode && { PREVENTIX_MODE: mode }) },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 10000,
    },
  )
  const done = once(app, 'exit')
  let stdout = '',
    stderr = ''
  app.stderr.on('data', (d) => {
    stderr += d
  })
  app.stdout.on('data', (d) => {
    stdout += d
    if (stdout.includes('http://127.0.0.1:')) app.kill('SIGTERM')
  })
  const [code] = await done
  assert.equal(code, 0, stderr)
  assert.ok(stdout.includes('• ' + (mode || 'preview') + ' •'))
}

test('persistent startup defaults to preview, revokes stale sessions and bills only after opting into UAT', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'preventix-start-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, 'data'))
  const file = join(dir, 'data', 'preventix.sqlite')
  const db = database(file)
  db.run(
    "INSERT INTO users(name,email,role,hash) VALUES ('Uji','admin@example.test','Admin','fixture')",
  )
  db.run("INSERT INTO sessions VALUES('before-restart',1,2000000000000)")
  db.run(
    "INSERT INTO customers(id,name,phone,area,address,plan,price,dueDay,commission,state,start,created) VALUES('test','A','','Area','','Paket',100000,10,0,'Aktif','2020-01-01','2020-01-01')",
  )
  db.close()
  for (const [mode, count] of [
    [undefined, 0],
    ['uat', 1],
    ['uat', 1],
  ]) {
    await boot(dir, mode)
    const db = database(file)
    try {
      assert.equal(db.one('SELECT count(*) n FROM sessions').n, 0)
      assert.equal(db.one('SELECT count(*) n FROM invoices').n, count)
      assert.equal(db.one('SELECT count(*) n FROM notices').n, count)
    } finally {
      db.close()
    }
  }
})
