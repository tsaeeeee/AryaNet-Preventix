import { z } from 'zod'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { actor } from './access.js'
import { now, check, audit, rupiah } from './core.js'
import { labelFor } from './labels.js'

export { archive, talk } from './chat.js'
export function portal(app, db, { demo, readOnly }) {
  app.get('/api/documents/:id/:kind', async (req, res) => {
    const u = req.user
    const kind = z.enum(['invoice', 'receipt']).parse(req.params.kind)
    const row = check(
      db.one(
        `SELECT i.*,l.id AS payment,l.date AS paid,l.via FROM invoices i LEFT JOIN ledger l ON l.invoice=i.id
    WHERE i.id=? AND (? OR i.customer=?)`,
        req.params.id,
        Number(['Finance', 'Owner'].includes(u.role)),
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
      if (!readOnly && u.role !== 'Owner')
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
