import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { check, byId, audit, localDate } from './core.js'
import { actor, recorded } from './access.js'
import { settle } from './billing.js'

// Only the test merchant and sandbox hosts are accepted. No customer PII is transmitted.
async function request(key, url, body) {
  check(key?.startsWith('SB-Mid-server-'), 'Midtrans Sandbox is disabled', 503)
  const r = await fetch(url, {
    method: body ? 'POST' : 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: 'Basic ' + Buffer.from(key + ':').toString('base64'),
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: body && JSON.stringify(body),
  })
  check(r.ok, 'Sandbox request failed. Check the order status.', 502)
  return r.json()
}
export async function checkout(db, user, id, key, send = request) {
  const { orderId, url, price } = db.tx(() => {
    const i = byId(db, 'invoices', id)
    check(
      !db.one('SELECT 1 FROM ledger WHERE invoice=?', id),
      'This invoice has already been paid',
      409,
    )
    const old = db.one('SELECT * FROM checkout WHERE invoice=?', id)
    if (old && old.status === 'open') return old
    check(
      old?.status !== 'waiting',
      'Check the previous order status first',
      409,
    )
    const orderId = 'PX-' + randomUUID()
    db.run(
      "INSERT OR REPLACE INTO checkout VALUES(?,?,NULL,'waiting')",
      id,
      orderId,
    )
    db.run(
      'INSERT INTO checkout_makers(orderId,maker) VALUES(?,?)',
      orderId,
      user.id,
    )
    audit(db, actor(user), 'Created sandbox order', id)
    return { orderId, price: i.price }
  })
  if (url) return { url }
  try {
    const result = await send(
      key,
      'https://app.sandbox.midtrans.com/snap/v1/transactions',
      { transaction_details: { order_id: orderId, gross_amount: price } },
    )
    const redirect = new URL(result.redirect_url)
    check(
      redirect.origin === 'https://app.sandbox.midtrans.com',
      'Invalid sandbox URL',
      502,
    )
    db.run(
      "UPDATE checkout SET url=?,status='open' WHERE orderId=? AND status='waiting'",
      redirect.href,
      orderId,
    )
    return { url: redirect.href }
  } catch (error) {
    // No redirect was delivered for this test-only order.
    db.run(
      "UPDATE checkout SET status='closed' WHERE orderId=? AND status='waiting'",
      orderId,
    )
    throw error
  }
}
export async function refresh(db, id, key, send = request) {
  const o = check(db.one('SELECT * FROM checkout WHERE invoice=?', id))
  if (o.status === 'paid') return { status: 'paid' }
  const r = await send(
    key,
    'https://api.sandbox.midtrans.com/v2/' + o.orderId + '/status',
  )
  return db.tx(() => {
    const i = byId(db, 'invoices', id)
    check(
      r.order_id === o.orderId &&
        r.currency === 'IDR' &&
        /^\d+(\.0+)?$/.test(r.gross_amount) &&
        Number(r.gross_amount) === i.price,
      'Order or amount mismatch',
      422,
    )
    const current = check(
      db.one('SELECT * FROM checkout WHERE orderId=?', o.orderId),
    )
    if (current.status === 'paid') return { status: 'paid' }
    const status = r.transaction_status
    if (['deny', 'cancel', 'expire', 'failure'].includes(status))
      db.run("UPDATE checkout SET status='closed' WHERE orderId=?", o.orderId)
    if (
      ['capture', 'settlement'].includes(status) &&
      String(r.status_code) === '200' &&
      (!r.fraud_status || r.fraud_status === 'accept') &&
      r.transaction_id
    ) {
      const date = (
        r.settlement_time ||
        r.transaction_time ||
        localDate()
      ).slice(0, 10)
      check(
        z.iso.date().safeParse(date).success,
        'Invalid payment gateway date',
        422,
      )
      const initiator = check(
        db.one(
          'SELECT maker AS id FROM checkout_makers WHERE orderId=?',
          o.orderId,
        ),
        'Sandbox order creator not found',
        409,
      )
      const receipt = settle(db, 'Midtrans Sandbox', {
        invoice: id,
        date,
        amount: i.price,
        via: 'Sandbox',
        account: 'Midtrans',
        reference: 'MID-' + r.transaction_id,
      })
      recorded(db, initiator, receipt)
      db.run("UPDATE checkout SET status='paid' WHERE orderId=?", o.orderId)
      return { status: 'paid' }
    }
    return { status: 'unpaid' }
  })
}
