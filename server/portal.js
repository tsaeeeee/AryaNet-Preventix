import { z } from 'zod'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { actor, requireTicket } from './access.js'
import { now, check, byId, audit, rupiah } from './core.js'
import { labelFor } from './labels.js'

const days90 = 90 * 86400000
function thread(db, u, id) {
  const t = byId(db, 'tickets', id)
  if (u.role === 'NOCC') requireTicket(db, u, id)
  else
    check(
      u.role === 'Admin' ||
        (u.role === 'Customer' && t.customer === u.customerRef),
      'Access denied',
      403,
    )
  return t
}
export function archive(db, time = Date.now()) {
  const cutoff = new Date(time - days90).toISOString()
  db.run(
    `INSERT INTO message_archive SELECT m.*,? FROM messages m JOIN tickets t ON t.id=m.ticket
 WHERE t.closed IS NOT NULL AND t.closed<=?`,
    new Date(time).toISOString(),
    cutoff,
  )
  db.run('DELETE FROM messages WHERE id IN (SELECT id FROM message_archive)')
}
export function talk(db, u, id, b) {
  const t = thread(db, u, id)
  check(!t.closed, 'This ticket is closed', 409)
  const { message } = z
    .strictObject({ message: z.string().trim().min(1).max(1500) })
    .parse(b)
  db.run(
    'INSERT INTO messages(ticket,uid,message,created) VALUES(?,?,?,?)',
    id,
    u.id,
    message,
    now(),
  )
  audit(db, actor(u), 'Sent ticket reply', id)
}
export function portal(app, db, { demo, readOnly }) {
  if (!readOnly) {
    db.tx(() => archive(db))
    const timer = setInterval(() => {
      try {
        db.tx(() => archive(db))
      } catch {
        console.warn('Chat archival delayed')
      }
    }, 3600000)
    timer.unref()
  }
  app.get('/api/conversations/:id', (req, res) => {
    const u = req.user,
      t = thread(db, u, req.params.id)
    const archived = !!t.closed && Date.parse(t.closed) <= Date.now() - days90
    if (archived && u.role === 'Customer')
      return res.json({ archived: true, closed: true, messages: [] })
    if (archived) audit(db, actor(u), 'Accessed archived conversation', t.id)
    const before = z.coerce
      .number()
      .int()
      .positive()
      .parse(req.query.before || Number.MAX_SAFE_INTEGER)
    const messages = db
      .all(
        `SELECT m.id,m.uid=? AS mine,CASE WHEN u.role='Customer' THEN 'Customer' ELSE 'AryaNet support' END AS sender,m.message,m.created
    FROM ${archived ? '(SELECT id,uid,message,created,ticket FROM message_archive UNION ALL SELECT id,uid,message,created,ticket FROM messages)' : 'messages'} m
    JOIN users u ON u.id=m.uid WHERE m.ticket=? AND m.id<? ORDER BY m.id DESC LIMIT 50`,
        u.id,
        t.id,
        before,
      )
      .reverse()
    res.json({
      messages,
      closed: !!t.closed,
      archived,
      opening: t.source === 'Pelanggan' ? t.title : null,
    })
  })
  app.get('/api/documents/:id/:kind', async (req, res) => {
    const u = req.user
    const kind = z.enum(['invoice', 'receipt']).parse(req.params.kind)
    const row = check(
      db.one(
        `SELECT i.*,l.id AS payment,l.date AS paid,l.via FROM invoices i LEFT JOIN ledger l ON l.invoice=i.id
    WHERE i.id=? AND (? OR i.customer=?)`,
        req.params.id,
        Number(u.role === 'Finance'),
        u.role === 'Customer' ? u.customerRef : null,
      ),
    )
    check(kind !== 'receipt' || row.payment, 'Not paid yet', 409)
    const doc = () =>
      db.one(
        'SELECT content FROM documents WHERE invoice=? AND kind=?',
        row.id,
        kind,
      )?.content
    let bytes = doc()
    if (!bytes) {
      const pdf = await makePdf(
        kind === 'receipt' ? 'Payment receipt' : 'Invoice',
        [
          ['Invoice number', row.id],
          ['Customer', row.name],
          ['Service ID', row.customer],
          ['Plan', row.plan],
          ['Period', row.period],
          ['Issued', row.issued],
          ['Due date', row.due],
          ...(kind === 'receipt'
            ? [
                ['Receipt', row.payment],
                ['Paid on', row.paid],
                ['Method', labelFor(row.via)],
              ]
            : []),
          ['Total', rupiah(row.price)],
        ],
        demo,
      )
      if (!readOnly)
        db.run(
          'INSERT OR IGNORE INTO documents VALUES(?,?,?,?)',
          row.id,
          kind,
          pdf,
          now(),
        )
      bytes = doc() || pdf
    }
    audit(db, actor(u), 'Downloaded ' + kind, row.id)
    res.attachment(row.id + '-' + kind + '.pdf').send(Buffer.from(bytes))
  })
}
export async function makePdf(title, items, demo) {
  const pdf = await PDFDocument.create(),
    page = pdf.addPage([595, 842])
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold),
    plain = await pdf.embedFont(StandardFonts.Helvetica)
  const navy = rgb(0.07, 0.16, 0.28),
    accent = rgb(0.77, 0.28, 0.06)
  const draw = (text, x, y, size, font = plain, color = navy) =>
    page.drawText(
      String(text)
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^ -~]/g, '?'),
      { x, y, size, font, color },
    )
  draw('ARYANET    /    PREVENTIX', 48, 782, 11, bold, accent)
  draw(title, 48, 730, 25, bold)
  let y = 680
  for (const [key, val] of items) {
    const lines = String(val).match(/[\s\S]{1,43}/g) || ['-']
    draw(key, 48, y, 11, bold)
    for (const part of lines) {
      draw(part, 202, y, 12)
      y -= 17
    }
    y -= 16
  }
  draw(
    demo
      ? 'DEMO    /    Test document only'
      : 'AryaNet    /    Private document',
    48,
    44,
    10,
    bold,
    accent,
  )
  return pdf.save()
}
