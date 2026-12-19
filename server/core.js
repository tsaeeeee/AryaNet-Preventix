import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

export function database(file = ':memory:') {
  const db = new DatabaseSync(file)
  db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'))
  return {
    all: (sql, ...args) => db.prepare(sql).all(...args),
    one: (sql, ...args) => db.prepare(sql).get(...args),
    run: (sql, ...args) => db.prepare(sql).run(...args),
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
export function check(value, message = 'Data tidak ditemukan', status = 404) {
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
  role: z.enum(['Admin', 'Finance', 'Sales', 'Teknisi']),
  password: z.string().min(12).max(160),
})
const derive = promisify(scrypt)
export async function addUser(db, input, actor = 'Sistem') {
  const u = userInput.parse(input),
    salt = randomBytes(18).toString('hex')
  const hash = salt + ':' + (await derive(u.password, salt, 64)).toString('hex')
  return db.tx(() => {
    const { lastInsertRowid: id } = db.run(
      'INSERT INTO users(name,email,role,hash) VALUES (?,?,?,?)',
      u.name,
      u.email,
      u.role,
      hash,
    )
    audit(db, actor, 'Tambah akun ' + u.role, String(id))
    return id
  })
}
export async function passwordValid(user, password) {
  const [salt, hash] = (user?.hash || 'missing:').split(':')
  const input = await derive(password, salt, 64)
  return !!user && timingSafeEqual(input, Buffer.from(hash, 'hex'))
}
