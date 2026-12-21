import { createHmac, timingSafeEqual } from 'node:crypto'
import { readFileSync, statSync, realpathSync } from 'node:fs'
import { isAbsolute, resolve, sep } from 'node:path'
import { z } from 'zod'

// The deployment operator provisions unique 160-bit Base32 seeds offline.
// No provisioning keys enter the database, client state, or application logs.
function decode(value) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  const bytes = []
  let word = 0,
    bits = 0
  for (const c of value) {
    word = (word << 5) | alphabet.indexOf(c)
    bits += 5
    if (bits >= 8) {
      bits -= 8
      bytes.push((word >>> bits) & 255)
    }
  }
  return Buffer.from(bytes)
}
export function staffKeys(path) {
  if (!path) return null
  const actual = realpathSync(path)
  const file = statSync(actual)
  if (
    !isAbsolute(path) ||
    !file.isFile() ||
    file.size > 1024 * 1024 ||
    (file.mode & 0o077) !== 0 ||
    actual.startsWith(resolve('dist') + sep)
  )
    throw Error(
      'Gunakan berkas MFA privat di luar dist dengan akses hanya pemilik',
    )
  try {
    const raw = JSON.parse(readFileSync(actual, 'utf8'))
    if (!Array.isArray(raw) || !raw.length) throw Error()
    const keys = new Map(),
      used = new Set()
    for (const row of raw) {
      const { email, secret } = z
        .strictObject({
          email: z.email().toLowerCase(),
          secret: z.string().regex(/^[A-Z2-7]{32}$/),
        })
        .parse(row)
      if (keys.has(email) || used.has(secret)) throw Error()
      keys.set(email, decode(secret))
      used.add(secret)
    }
    return keys
  } catch {
    throw Error('Berkas MFA tidak valid atau terdapat akun/kunci duplikat')
  }
}

// RFC 6238 / RFC 4226, six digits, 30 seconds. Do not accept future codes.
// A single conditional write prevents parallel requests from reusing a step.
export function acceptCode(db, user, keys, code, time = Date.now()) {
  if (!keys || user.role === 'Customer') return true
  const key = keys.get(user.email.toLowerCase())
  if (!key || !code || !/^\d{6}$/.test(code)) return false
  const step = Math.floor(time / 30000)
  for (const counter of [step, step - 1]) {
    if (counter < 0) continue
    const message = Buffer.alloc(8)
    message.writeBigUInt64BE(BigInt(counter))
    const digest = createHmac('sha1', key).update(message).digest()
    const offset = digest.at(-1) & 15
    const otp = ((digest.readUInt32BE(offset) & 0x7fffffff) % 1000000)
      .toString()
      .padStart(6, '0')
    if (timingSafeEqual(Buffer.from(otp), Buffer.from(code))) {
      return (
        db.run(
          `INSERT INTO mfa_steps(uid,step) VALUES (?,?)
    ON CONFLICT(uid) DO UPDATE SET step=excluded.step WHERE excluded.step>mfa_steps.step`,
          user.id,
          counter,
        ).changes === 1
      )
    }
  }
  return false
}
