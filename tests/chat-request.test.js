import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { chatRequestId } from '../src/chat-request.js'

test('Chat uses the browser UUID when available', () => {
  const value = crypto.randomUUID()
  assert.equal(chatRequestId({ randomUUID: () => value }), value)
})
test('Chat without randomUUID still produces server-compatible version 4 IDs', () => {
  const fallback = { getRandomValues: crypto.getRandomValues.bind(crypto) }
  const ids = new Set(
    Array.from({ length: 128 }, () => chatRequestId(fallback)),
  )
  assert.equal(ids.size, 128)
  for (const id of ids) assert.equal(z.uuidv4().parse(id), id)
  assert.equal(
    chatRequestId({ getRandomValues: (b) => b.fill(255) }),
    'ffffffff-ffff-4fff-bfff-ffffffffffff',
  )
})
test('Chat reports unavailable randomness without falling back to weak IDs', () => {
  assert.throws(() => chatRequestId({}), /updated browser over HTTPS/)
})
