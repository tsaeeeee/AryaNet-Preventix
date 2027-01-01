import { labelFor } from './labels.js'
import { DatabaseSync, backup } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

// Earlier schemas restricted the role list. Rebuild only this table, preserving IDs,
// foreign keys and password hashes. Old sessions must sign in again.
function initialize(db, schema) {
  const version = db.prepare('PRAGMA user_version').get().user_version
  if (version > 3) throw Error('Database schema is newer than this application')
  const legacy =
    version < 2 &&
    db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='users'",
      )
      .get()
  const begin = schema.indexOf('CREATE TABLE IF NOT EXISTS users(')
  db.exec(schema.slice(0, begin))
  if (legacy) db.exec('PRAGMA foreign_keys=OFF')
  db.exec('BEGIN IMMEDIATE')
  try {
    if (legacy) {
      const ddl = schema.slice(
        begin,
        schema.indexOf('CREATE TABLE IF NOT EXISTS sessions('),
      )
      db.exec(ddl.replace('IF NOT EXISTS users(', 'users_v1('))
      const fields =
        'id,name,email,role,hash,enabled' +
        (version === 1 ? ',customerRef,area,site' : '')
      db.exec(`INSERT INTO users_v1(${fields})
        SELECT ${fields} FROM users;
        DELETE FROM sessions;
        DROP TABLE users;
        ALTER TABLE users_v1 RENAME TO users;`)
    }
    db.exec(schema.slice(begin))
    if (db.prepare('PRAGMA foreign_key_check').get())
      throw Error('Inconsistent database references')
    db.exec('PRAGMA user_version=3; COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  db.exec('PRAGMA foreign_keys=ON')
}
export function database(file = ':memory:') {
  const db = new DatabaseSync(file)
  const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8')
  try {
    initialize(db, schema)
  } catch (err) {
    db.close()
    throw err
  }
  return {
    all: (sql, ...args) => db.prepare(sql).all(...args),
    one: (sql, ...args) => db.prepare(sql).get(...args),
    run: (sql, ...args) => db.prepare(sql).run(...args),
    snapshot: (path) => backup(db, path),
    close: () => db.close(),
    tx(fn) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const out = fn()
        if (out instanceof Promise)
          throw Error('Transactions must be synchronous')
        db.exec('COMMIT')
        return out
      } catch (err) {
        db.exec('ROLLBACK')
        throw err
      }
    },
  }
}
export class Problem extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}
export function check(value, message = 'Record not found', status = 404) {
  if (!value) throw new Problem(message, status)
  return value
}
export const now = () => new Date().toISOString()
export const localDate = (t = Date.now()) =>
  new Date(+new Date(t) + 7 * 3600000).toISOString().slice(0, 10)
export const date = z.iso.date(),
  money = z.number().int().positive().max(100000000000)
export const line = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^\r\n]+$/)
export const optionalText = z.string().trim().max(500).default('')
export const rupiah = (n) => 'Rp' + n.toLocaleString('id-ID')
export const byId = (db, table, id) =>
  check(db.one('SELECT * FROM ' + table + ' WHERE id=?', id))
export function next(db, prefix, len = 4) {
  const { value } = db.one(
    'INSERT INTO sequences VALUES(?,1) ON CONFLICT(prefix) DO UPDATE SET value=value+1 RETURNING value',
    prefix,
  )
  return prefix + '-' + String(value).padStart(len, '0')
}
export const audit = (db, actor, action, id) =>
  db.run(
    'INSERT INTO audit(actor,action,entity,created) VALUES(?,?,?,?)',
    actor,
    action,
    id,
    now(),
  )
export function notice(db, event, entity, target, message) {
  db.run(
    'INSERT INTO notices(event,entity,target,message,created) VALUES(?,?,?,?,?) ON CONFLICT(event) DO NOTHING',
    event,
    entity,
    target,
    message,
    now(),
  )
}
export const userInput = z.object({
  name: line,
  email: z.email().toLowerCase(),
  role: z.enum([
    'Admin',
    'Finance',
    'Sales',
    'Teknisi',
    'NOCC',
    'Customer',
    'Partner',
    'Owner',
  ]),
  customerRef: line.optional(),
  area: line.optional(),
  site: line.optional(),
  password: z.string().min(12).max(160),
})
const derive = promisify(scrypt)
export async function addUser(
  db,
  input,
  actor = 'System',
  confirm = () => {},
  afterCreate = () => {},
) {
  const u = userInput.parse(input),
    salt = randomBytes(18).toString('hex')
  const hash = salt + ':' + (await derive(u.password, salt, 64)).toString('hex')
  return db.tx(() => {
    confirm()
    const customer = u.role === 'Customer',
      noc = u.role === 'NOCC'
    if (customer)
      check(
        u.customerRef &&
          db.one('SELECT 1 FROM customers WHERE id=?', u.customerRef),
        'Select a registered customer',
        422,
      )
    if (noc) check(u.area, 'Select an area for this NOCC account', 422)
    const { lastInsertRowid: id } = db.run(
      'INSERT INTO users(name,email,role,hash,customerRef,area,site) VALUES (?,?,?,?,?,?,?)',
      u.name,
      u.email,
      u.role,
      hash,
      customer ? u.customerRef : null,
      noc ? u.area : null,
      noc ? u.site || null : null,
    )
    afterCreate(id)
    audit(db, actor, 'Created account · ' + labelFor(u.role), String(id))
    return id
  })
}
export async function passwordValid(user, password) {
  const [salt, hash] = (user?.hash || 'missing:').split(':')
  const input = await derive(password, salt, 64)
  return !!user && timingSafeEqual(input, Buffer.from(hash, 'hex'))
}
