import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { database } from '../server/core.js'
import { staffKeys, acceptCode } from '../server/mfa.js'
import { reconcile, requireCheckedReceipt } from '../server/access.js'
import { createApp } from '../server/app.js'

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'preventix-upgrade-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
test('upgrade of v0.1 preserves references, disables old sessions, legacy entries remain unverified', (t) => {
  const path = join(scratch(t), 'test.sqlite')
  const old = new DatabaseSync(path)
  old.exec(`
 CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT NOT NULL,email TEXT UNIQUE COLLATE NOCASE NOT NULL, role TEXT NOT NULL CHECK(role IN ('Admin','Finance','Teknisi','Sales')),hash TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1) STRICT;
 CREATE TABLE sessions(token TEXT PRIMARY KEY,uid INTEGER REFERENCES users,expires INTEGER NOT NULL) STRICT;
 INSERT INTO users VALUES(11,'A','a@example.test','Admin','fixture',1),(20,'B','b@example.test','Sales','fixture',0);
 CREATE TABLE assignment_fixture(id INTEGER REFERENCES users);
 INSERT INTO assignment_fixture VALUES(20);
 INSERT INTO sessions VALUES('old',11,1000);
 `)
  old.close()
  const db = database(path)
  assert.equal(db.one('SELECT count(*) n FROM sessions').n, 0)
  assert.equal(db.one('SELECT hash FROM users WHERE id=11').hash, 'fixture')
  assert.equal(
    db.one(
      'SELECT enabled FROM users JOIN assignment_fixture a ON a.id=users.id',
    ).enabled,
    0,
  )
  assert.deepEqual(db.all('PRAGMA foreign_key_check'), [])
  assert.equal(db.one('PRAGMA foreign_keys').foreign_keys, 1)
  assert.throws(
    () =>
      db.run(
        "INSERT INTO users(name,email,role,hash) VALUES('C','c@demo.test','Customer','x')",
      ),
    /CHECK/,
  )
  db.run(
    "INSERT INTO users(name,email,role,hash,area) VALUES('N','n@demo.test','NOCC','x','U')",
  )
  // A legacy reconciliation date alone cannot authorize a commission.
  db.run(
    "INSERT INTO customers(id,name,phone,area,address,plan,price,dueDay,commission,state,created) VALUES('test','A','','Area','','Paket',100000,10,1000,'Aktif','2026-01-01')",
  )
  db.run(
    "INSERT INTO ledger(id,date,via,account,amount,category,reference,verifiedBy,reconciled) VALUES('old','2026-01-01','Cash','A',100000,'Langganan','TEST','A','2026-01-01')",
  )
  db.run(
    "INSERT INTO commissions(customer,sales,amount,receipt) VALUES('test',20,1000,'old')",
  )
  assert.throws(
    () => requireCheckedReceipt(db, 'test'),
    /Reconcile the payment/,
  )
  db.run('UPDATE ledger SET reconciled=NULL')
  assert.throws(() => reconcile(db, { id: 11 }, 'old'), /original recorder/)
  db.close()
  const reopened = database(path)
  assert.equal(reopened.one('SELECT count(*) n FROM users').n, 3)
  reopened.close()
})
test('shared access requires a private key file and enforces six-digit RFC 6238 codes once per step', (t) => {
  const path = join(scratch(t), 'test-keys.json')
  // Public interoperability vector from RFC 6238, Appendix B.
  const row = {
    email: 'a@demo.test',
    secret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
  }
  writeFileSync(path, JSON.stringify([row]), { mode: 0o600 })
  const keys = staffKeys(path),
    db = database()
  t.after(() => db.close())
  assert.throws(() => createApp(db, { secure: true }), /STAFF_TOTP_FILE/)
  db.run(
    "INSERT INTO users(name,email,role,hash) VALUES('A','a@demo.test','Admin','x')",
  )
  const user = db.one('SELECT * FROM users')
  assert.equal(acceptCode(db, user, keys, undefined, 59000), false)
  assert.equal(acceptCode(db, user, keys, '287082', 59000), true)
  assert.equal(acceptCode(db, user, keys, '287082', 60000), false)
  assert.equal(acceptCode(db, user, keys, '287082', 90000), false)
  assert.equal(acceptCode(db, user, keys, '081804', 1111111109000), true)
  assert.equal(
    acceptCode(
      db,
      { ...user, email: 'b@demo.test' },
      keys,
      '081804',
      1111111109000,
    ),
    false,
  )
  writeFileSync(path, JSON.stringify([row, { ...row, email: 'b@demo.test' }]))
  assert.throws(() => staffKeys(path), /duplicate account/)
  chmodSync(path, 0o644)
  assert.throws(() => staffKeys(path), /private MFA file/)
})
