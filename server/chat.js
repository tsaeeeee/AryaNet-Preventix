import { cleanPhoto } from './field.js'
import { pulse } from './jobs.js'
import { z } from 'zod'
import { actor, requireTicket } from './access.js'
import { check, byId, now, audit } from './core.js'

const days90 = 90 * 86400000
const readers = ['Admin', 'NOCC', 'Customer', 'Owner']
const writers = readers.filter((r) => r !== 'Owner')
const messageId = z.coerce.number().int().positive()
function thread(db, u, id) {
  check(readers.includes(u.role), 'Access denied', 403)
  const t = byId(db, 'tickets', id)
  if (u.role === 'NOCC') requireTicket(db, u, id)
  if (u.role === 'Customer')
    check(t.customer === u.customerRef, 'Access denied', 403)
  return t
}
const expired = (t) => !!t.closed && Date.parse(t.closed) <= Date.now() - days90

// Preview and unread counts use the same area/service restrictions as the full chat.
// Only the customer's opening text can appear, never internal ticket titles or notes.
function visible(u) {
  check(readers.includes(u.role), 'Access denied', 403)
  const customer = u.role === 'Customer'
  const scope = customer
    ? 't.customer=? AND (t.closed IS NULL OR t.closed>?)'
    : u.role === 'NOCC'
      ? 'c.area=?'
      : '1'
  const params = customer
    ? [u.customerRef, new Date(Date.now() - days90).toISOString()]
    : u.role === 'NOCC'
      ? [u.area]
      : []
  return { scope, params }
}
// The public opening of a customer ticket behaves like message zero.
// It can be acknowledged before the first reply without copying the ticket title.
function chatList(db, u, countOnly = false) {
  const customer = u.role === 'Customer'
  const { scope, params } = visible(u)
  const unread =
    u.role === 'Owner'
      ? '0'
      : `(SELECT COUNT(*) FROM messages n
   WHERE n.ticket=t.id AND n.id>COALESCE(r.lastMessage,0) AND n.uid<>rUser.id)
   + CASE WHEN rUser.role<>'Customer' AND r.uid IS NULL AND t.source='Pelanggan' AND t.closed IS NULL THEN 1 ELSE 0 END`
  const fields = `t.id,t.kind,t.status,t.created,t.closed,t.customer,
 ${customer ? "'AryaNet support'" : 'c.name'} AS name,
 coalesce(m.created,t.closed,t.created) AS activity,COALESCE(m.id,0) AS latest,
 substr(COALESCE(m.message,CASE WHEN t.source='Pelanggan' THEN t.title END),1,110) AS preview,
 CASE WHEN m.id IS NULL THEN t.source='Pelanggan' AND rUser.role='Customer' ELSE m.uid=rUser.id END AS mine,
 ${unread} AS unread`
  const base = `FROM tickets t JOIN customers c ON t.customer=c.id JOIN users rUser ON rUser.id=?
 LEFT JOIN chat_reads r ON r.ticket=t.id AND r.uid=rUser.id`
  if (countOnly)
    return db.one(
      `SELECT COALESCE(sum(${unread}),0) AS count,
 max((SELECT MAX(n.id) FROM messages n WHERE n.ticket=t.id AND n.uid<>rUser.id AND n.id>COALESCE(r.lastMessage,0))) AS newest,
 max(CASE WHEN t.source='Pelanggan' AND t.closed IS NULL AND r.uid IS NULL AND rUser.role<>'Customer' THEN t.rowid END) AS opening ${base} WHERE ${scope}`,
      u.id,
      ...params,
    )
  return db.all(
    `SELECT ${fields} ${base}
 LEFT JOIN messages m ON m.id=(SELECT MAX(x.id) FROM messages x WHERE x.ticket=t.id)
 WHERE ${scope} ORDER BY activity DESC,t.id DESC`,
    u.id,
    ...params,
  )
}
export function archive(db, time = Date.now()) {
  const cutoff = new Date(time - days90).toISOString()
  db.run(
    `INSERT INTO message_archive SELECT m.*,? FROM messages m JOIN tickets t ON t.id=m.ticket
 WHERE t.closed IS NOT NULL AND t.closed<=?`,
    new Date(time).toISOString(),
    cutoff,
  )
  db.run(
    'DELETE FROM messages WHERE ticket IN (SELECT id FROM tickets WHERE closed<=?)',
    cutoff,
  )
}
export function talk(db, u, id, b) {
  check(writers.includes(u.role), 'Chat is read-only', 403)
  const t = thread(db, u, id)
  check(!t.closed, 'This ticket is closed', 409)
  const { message, request, photo } = z
    .strictObject({
      message: z.string().trim().min(1).max(1500),
      request: z.uuid().optional(),
      photo: z.string().max(750000).optional(),
    })
    .parse(b)
  const bytes = photo === undefined ? null : cleanPhoto(photo)
  if (request) {
    const old = db.one(
      'SELECT ticket,message FROM chat_sends WHERE uid=? AND request=?',
      u.id,
      request,
    )
    if (old) {
      check(
        old.ticket === id &&
          db.one(
            'SELECT id FROM messages WHERE id=? AND message=?',
            old.message,
            message,
          ),
        'Request already used',
        409,
      )
      const stored = db.one(
        'SELECT content FROM chat_photos WHERE message=?',
        old.message,
      )
      check(
        bytes ? stored && bytes.equals(stored.content) : !stored,
        'Request already used',
        409,
      )
      return { id: old.message }
    }
  }
  if (bytes)
    check(
      db.one('SELECT count(*) n FROM chat_photos WHERE ticket=?', id).n < 12,
      'Maximum 12 photos per ticket',
      409,
    )
  const result = db.run(
    'INSERT INTO messages(ticket,uid,message,created) VALUES(?,?,?,?)',
    id,
    u.id,
    message,
    now(),
  )
  if (bytes)
    db.run(
      'INSERT INTO chat_photos VALUES(?,?,?)',
      result.lastInsertRowid,
      id,
      bytes,
    )
  if (request)
    db.run(
      'INSERT INTO chat_sends VALUES(?,?,?,?)',
      u.id,
      request,
      id,
      result.lastInsertRowid,
    )
  audit(db, actor(u), 'Sent ticket reply', id)
  return { id: result.lastInsertRowid }
}
export function chatRoutes(app, post, db, readOnly) {
  if (!readOnly) {
    db.tx(() => archive(db))
    pulse(db, 'archive', true)
    const timer = setInterval(() => {
      try {
        db.tx(() => archive(db))
        pulse(db, 'archive', true)
      } catch {
        pulse(db, 'archive', false)
        console.warn('Chat archival delayed')
      }
    }, 3600000)
    timer.unref()
  }
  app.get('/api/chat-photo/:id', (req, res) => {
    const id = messageId.parse(req.params.id)
    check(readers.includes(req.user.role), 'Access denied', 403)
    const { ticket } = check(
      db.one('SELECT ticket FROM chat_photos WHERE message=?', id),
    )
    const t = thread(db, req.user, ticket)
    check(req.user.role !== 'Customer' || !expired(t), 'Photo unavailable', 404)
    res
      .type('jpg')
      .send(
        Buffer.from(
          db.one('SELECT content FROM chat_photos WHERE message=?', id).content,
        ),
      )
  })
  app.get('/api/chats', (req, res) => res.json(chatList(db, req.user)))
  app.get('/api/chats/unread', (req, res) =>
    res.json(chatList(db, req.user, true)),
  )
  post('chats/:id/read', writers, (u, b, id) => {
    const t = thread(db, u, id)
    const latest = z.number().int().nonnegative().parse(b.latest)
    check(
      !expired(t) &&
        (latest === 0
          ? t.source === 'Pelanggan'
          : db.one(
              'SELECT 1 FROM messages WHERE id=? AND ticket=?',
              latest,
              id,
            )),
      'Message is unavailable',
      404,
    )
    db.run(
      'INSERT INTO chat_reads VALUES(?,?,?) ON CONFLICT(uid,ticket) DO UPDATE SET lastMessage=max(lastMessage,excluded.lastMessage)',
      u.id,
      id,
      latest,
    )
  })
  for (const path of ['chats/:id', 'conversations/:id']) {
    post(path, writers, (u, b, id) => talk(db, u, id, b))
    app.get('/api/' + path, (req, res) => {
      const u = req.user,
        t = thread(db, u, req.params.id)
      const archived = expired(t)
      if (archived && u.role === 'Customer')
        return res.json({ archived: true, closed: true, messages: [] })
      const previous = req.query.before !== undefined
      const cursor = messageId
        .optional()
        .parse(req.query.before ?? req.query.after)
      if (archived) audit(db, actor(u), 'Accessed archived chat', t.id)
      const newer = !previous && !!cursor
      const messages = db.all(
        `SELECT m.id,m.uid=? AS mine,CASE WHEN u.role='Customer' THEN 'Customer' ELSE 'AryaNet support' END AS sender,m.message,m.created,EXISTS(SELECT 1 FROM chat_photos p WHERE p.message=m.id AND p.ticket=m.ticket) AS photo
    FROM ${archived ? '(SELECT id,uid,message,created,ticket FROM message_archive UNION ALL SELECT id,uid,message,created,ticket FROM messages)' : 'messages'} m
    JOIN users u ON u.id=m.uid WHERE m.ticket=? AND m.id${newer ? '>' : '<'}? ORDER BY m.id ${newer ? 'ASC' : 'DESC'} LIMIT 51`,
        u.id,
        t.id,
        cursor ?? Number.MAX_SAFE_INTEGER,
      )
      const more = messages.length > 50
      if (more) messages.pop()
      if (!newer) messages.reverse()
      res.json({
        messages,
        more,
        closed: !!t.closed,
        archived,
        opening: t.source === 'Pelanggan' ? t.title : null,
      })
    })
  }
}
