import {
  randomInt,
  randomBytes,
  createHmac,
  timingSafeEqual,
} from 'node:crypto'
import { check, Problem } from './core.js'

// Challenges are short lived, process-local and bound to both the user and
// registered number. Restarting drops all outstanding codes.
export function customerAuth(db, { demo = false, sendOtp = null } = {}) {
  const secret = randomBytes(32)
  const active = new Map()
  const sign = (id, phone, code) =>
    createHmac('sha256', secret)
      .update(JSON.stringify([id, phone, code]))
      .digest()
  return async (u, otp, challenge) => {
    const phone = db.one(
      'SELECT phone FROM customers WHERE id=?',
      u.customerRef,
    )?.phone
    check(
      phone && /^(?:[+]?62|0)8\d{7,12}$/.test(phone),
      'Contact support to verify the registered number.',
      422,
    )
    const at = Date.now(),
      last = active.get(u.id)
    if (challenge) {
      check(
        last && last.id === challenge && last.ready && last.until > at,
        'Request a new code.',
        401,
      )
      last.tries++
      if (last.tries >= 5) active.delete(u.id)
      check(
        timingSafeEqual(last.digest, sign(last.id, phone, otp)),
        'Check your WhatsApp code.',
        401,
      )
      active.delete(u.id)
      return null
    }
    check(
      !last || last.sent + 60000 <= at,
      'Please wait one minute before requesting another code.',
      429,
    )
    check(
      sendOtp || demo,
      'WhatsApp verification is unavailable. Contact support.',
      503,
    )
    const id = randomBytes(20).toString('hex')
    const code = String(randomInt(1000000)).padStart(6, '0')
    const record = {
      id,
      digest: sign(id, phone, code),
      tries: 0,
      until: at + 300000,
      sent: at,
      ready: false,
    }
    active.set(u.id, record)
    if (!demo) {
      try {
        await sendOtp(phone, code)
      } catch {
        throw new Problem('Unable to send a verification code.', 503)
      }
    }
    record.ready = true
    return { challenge: id, ...(demo ? { simulation: code } : {}) }
  }
}
// Explicitly configured HTTPS middleware only. No provider-specific contract is assumed.
export function delivery(env) {
  if (!env.WA_OTP_URL && !env.WA_OTP_TOKEN) return null
  const url = new URL(env.WA_OTP_URL)
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !env.WA_OTP_TOKEN
  )
    throw Error('Invalid WhatsApp OTP configuration')
  return async (phone, code) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + env.WA_OTP_TOKEN,
      },
      body: JSON.stringify({
        to: phone.replace(/^(?:[+]?62|0)/, '62'),
        code,
        expiresIn: 300,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    })
    await res.body?.cancel()
    if (!res.ok) throw Error('Delivery rejected')
  }
}
