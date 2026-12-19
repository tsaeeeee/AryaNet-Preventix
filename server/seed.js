import { randomBytes } from 'node:crypto'
import { addUser, localDate, now } from './core.js'
import {
  saveCustomer,
  observe,
  createTicket,
  updateTicket,
} from './operations.js'
import { manualPay, cashEntry } from './billing.js'

export async function seed(db) {
  const password = randomBytes(12).toString('base64url')
  for (const [name, role] of [
    ['Nara Putri', 'Admin'],
    ['Sinta Laras', 'Sales'],
    ['Bagas Adi', 'Teknisi'],
    ['Dani Saputra', 'Finance'],
  ])
    await addUser(db, {
      name,
      role,
      email: role.toLowerCase() + '@demo.test',
      password: role === 'Admin' ? password : randomBytes(32).toString('hex'),
    })
  console.log('Demo lokal dengan data sintetis • admin@demo.test • ' + password)
  const u = db.one('SELECT * FROM users WHERE id=1')
  const first = localDate().slice(0, 8),
    day = +localDate().slice(8),
    at = (d) => first + String(d).padStart(2, '0')
  const names = [
    'Alma',
    'Raka',
    'Rumi',
    'Jaya',
    'Vina',
    'Pandu',
    'Rani',
    'Dio',
    'Adi',
    'Lina',
    'Aryo',
    'Nita',
  ]
  const family = [
    'Utama',
    'Nugraha',
    'Permata',
    'Wisesa',
    'Wijaya',
    'Satria',
    'Aruna',
    'Pratama',
    'Kirana',
    'Cahya',
  ]
  db.tx(() => {
    for (let i = 0; i < 96; i++) {
      const name = names[i % 12] + ' ' + family[Math.floor(i / 12)],
        price = [125000, 175000, 250000, 350000][i % 4]
      const { id, invoice } = saveCustomer(
        db,
        u,
        {
          name,
          phone: '080000000' + String(i).padStart(2, '0'),
          area: ['Sawojajar', 'Pakis', 'Ngrangin', 'Blimbing', 'Sukun'][i % 5],
          plan:
            ['Rumah 20', 'Rumah 35', 'Rumah 50', 'Bisnis 100'][i % 4] + ' Mbps',
          pppoe: 'demo_' + i,
          sales: i % 3 === 0 ? 2 : null,
          commission: i % 3 === 0 ? 25000 : 0,
          price,
          dueDay: [5, 10, 15, 20, 25][i % 5],
          state: i < 92 ? 'Aktif' : 'Pemasangan',
        },
        null,
        at(1),
      )
      if (!invoice) continue
      if (i % 4 !== 0 && i % 11 !== 0) {
        const via = ['Cash', 'BCA', 'BCA QRIS', 'Mandiri', 'BCA'][i % 5]
        manualPay(db, u.name, {
          invoice,
          via,
          date: at(1 + (Math.floor(Math.abs(Math.sin(i * 1.41)) * 107) % day)),
          account: via === 'Cash' ? 'Loket pusat' : name,
          reference: 'TEST-' + i,
          amount: price,
        })
      } else if (i % 3 === 0)
        db.run(
          "UPDATE invoices SET followup='Janji',promised=? WHERE id=?",
          at(day),
          invoice,
        )
      const offline = i % 18 === 0
      observe(db, {
        customer: id,
        ppp: offline ? 'Offline' : 'Online',
        optic: offline ? 'LOS' : 'Normal',
        rx: offline ? null : -15 - (i % 13),
        temp: 39 + (i % 12),
        sessionUptime: offline ? null : i * 887,
        deviceUptime: 120000 + i * 3590,
        sampled: now(),
        lastInform: new Date(Date.now() - 60000 * (i % 23)).toISOString(),
      })
      if (offline) {
        const t = createTicket(db, u.name, {
          customer: id,
          kind: 'GGN',
          title: 'Koneksi terputus',
          priority: i % 4 ? 'Tinggi' : 'Normal',
        })
        if (i % 4)
          updateTicket(db, u, t.id, {
            technician: 3,
            status: 'Diproses',
            revision: 1,
          })
      }
    }
    for (const [n, category, amount] of [
      [1, 'Upstream', 2850000],
      [2, 'Material instalasi', 765000],
      [3, 'Transport teknisi', 430000],
    ])
      cashEntry(db, u.name, {
        category,
        amount,
        date: at(Math.max(1, day - n * 3)),
        direction: 'Keluar',
        via: 'BCA',
        account: 'Operasional',
        reference: 'OUT-' + n,
      })
  })
}
