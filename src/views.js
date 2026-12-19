import { fmt, rp, duration, sum } from './format.js'
import {
  LayoutDashboard,
  Users,
  ReceiptText,
  Wallet,
  ClipboardList,
  RadioTower,
  NotebookText,
  BadgePercent,
  MessagesSquare,
  ShieldCheck,
  History,
} from '@lucide/vue'
const fin = ['Admin', 'Finance'],
  ops = ['Admin', 'Teknisi'],
  all = [...fin, 'Teknisi', 'Sales']
export const pages = [
  [
    'Ringkasan',
    'Ringkasan',
    LayoutDashboard,
    fin,
    'Utama',
    'Pelanggan baru',
    'customer',
  ],
  ['Pelanggan', 'Pelanggan', Users, all, 'Utama', 'Pelanggan baru', 'customer'],
  [
    'Tagihan',
    'Tagihan',
    ReceiptText,
    fin,
    'Keuangan',
    'Terbitkan tagihan',
    'cycle',
  ],
  ['Kas', 'Arus kas', Wallet, fin, 'Keuangan', 'Catat transaksi', 'cash'],
  [
    'Tiket',
    'Tiket teknis',
    ClipboardList,
    ops,
    'Operasional',
    'Tiket baru',
    'newTicket',
  ],
  [
    'Monitor',
    'Monitoring',
    RadioTower,
    ops,
    'Operasional',
    'Catat sampel',
    'observation',
  ],
  [
    'Laporan',
    'Laporan teknis',
    NotebookText,
    ops,
    'Operasional',
    'Tambah laporan',
    'report',
  ],
  [
    'Sales',
    'Sales & komisi',
    BadgePercent,
    [...fin, 'Sales'],
    'Operasional',
    'Pelanggan baru',
    'customer',
  ],
  ['Pesan', 'Notifikasi', MessagesSquare, [...fin, 'Teknisi'], 'Sistem'],
  ['Akun', 'Akun tim', ShieldCheck, ['Admin'], 'Sistem', 'Tambah akun', 'user'],
  ['Log', 'Riwayat aktivitas', History, ['Admin'], 'Sistem'],
]
export function view(db, page) {
  const {
    customers,
    invoices,
    ledger,
    users,
    tickets,
    metrics,
    reports,
    sales,
    notices,
    audit,
  } = db
  const people = Object.fromEntries(users.map((u) => [u.id, u.name]))
  const clients = Object.fromEntries(customers.map((c) => [c.id, c]))
  const customer = (id) => clients[id]?.name || id
  const table = (columns, rows, summary = [], note = '') => ({
    columns,
    rows,
    summary,
    note,
  })
  const row = (item, cells, status, form, action, other = '') => ({
    item,
    cells,
    status,
    form,
    action,
    other,
  })
  const active = customers.filter((c) => c.state === 'Aktif')
  switch (page) {
    case 'Pelanggan':
      return table(
        ['Nama pelanggan', 'PPPoE', 'Area', 'Paket', 'Tarif / bulan', 'Status'],
        customers.map((c) =>
          row(
            c,
            [[c.name, c.id], c.pppoe, c.area, c.plan, rp(c.price), c.state],
            c.state,
            'customer',
            fin.includes(db.me.role) ? 'Kelola' : 'Detail',
            c.phone,
          ),
        ),
        [
          ['Aktif', active.length],
          [
            'Pemasangan',
            customers.filter((c) => c.state === 'Pemasangan').length,
          ],
          ['Suspend', customers.filter((c) => c.state === 'Suspend').length],
        ],
      )
    case 'Tagihan':
      return table(
        ['Tagihan', 'Pelanggan', 'Jatuh tempo', 'Nominal', 'Status'],
        invoices.map((i) =>
          row(
            i,
            [
              [i.id, i.plan],
              [i.name, i.customer],
              i.promised && !i.payment
                ? [fmt(i.due), 'Janji ' + fmt(i.promised)]
                : fmt(i.due),
              rp(i.price),
              i.status,
            ],
            i.status,
            'invoice',
            'Detail',
            i.payment || '',
          ),
        ),
        [
          ['Nilai tagihan', rp(sum(invoices, 'price'))],
          [
            'Lunas',
            rp(
              sum(
                invoices.filter((i) => i.payment),
                'price',
              ),
            ),
          ],
          [
            'Belum lunas',
            rp(
              sum(
                invoices.filter((i) => !i.payment),
                'price',
              ),
            ),
          ],
        ],
        'Periode mengikuti bulan tagihan. Pembayaran dicatat pada tanggal uang diterima.',
      )
    case 'Kas':
      return table(
        [
          'Transaksi',
          'Tanggal',
          'Via',
          'Atas nama / petugas',
          'Nilai',
          'Rekonsiliasi',
        ],
        ledger.map((l) =>
          row(
            l,
            [
              [l.id, l.category],
              fmt(l.date),
              l.via,
              l.account,
              rp(l.amount),
              l.reconciled ? 'Cocok' : 'Belum',
            ],
            l.reconciled ? 'Cocok' : 'Belum',
            'receipt',
            'Detail',
            [l.invoice, l.reference].join(' '),
          ),
        ),
        [
          ['Masuk', rp(sum(ledger.filter((l) => l.amount > 0)))],
          ['Keluar', rp(-sum(ledger.filter((l) => l.amount < 0)))],
          ['Arus kas bersih', rp(sum(ledger))],
        ],
        'Kas berdasarkan tanggal transaksi. Filter nama petugas untuk memeriksa setoran tunai.',
      )
    case 'Tiket':
      return table(
        ['Tiket', 'Pelanggan', 'Prioritas', 'Pelaksana', 'Status'],
        tickets.map((t) =>
          row(
            t,
            [
              [t.id, t.title],
              [customer(t.customer), clients[t.customer].area],
              t.priority,
              people[t.technician],
              t.status,
            ],
            t.status,
            'ticket',
            'Buka',
            t.customer,
          ),
        ),
        [
          ['Terbuka', tickets.filter((t) => !t.closed).length],
          ['Belum ditugaskan', tickets.filter((t) => !t.technician).length],
          ['Selesai', tickets.filter((t) => t.closed).length],
        ],
      )
    case 'Monitor': {
      const mindex = Object.fromEntries(metrics.map((m) => [m.customer, m]))
      return table(
        [
          'Pelanggan',
          'PPPoE',
          'Optik',
          'RX (dBm)',
          'Suhu (°C)',
          'Uptime perangkat',
          'Uptime PPP',
          'Sampel terakhir',
        ],
        active.map((c) => {
          const m = mindex[c.id] || {}
          const state = m.maintenance ? 'Maintenance' : m.ppp || 'Unknown'
          return row(
            { customer: c.id, ...m },
            [
              [c.name, c.pppoe],
              state,
              m.optic,
              m.rx,
              m.temp,
              duration(m.deviceUptime),
              duration(m.sessionUptime),
              fmt(m.sampled, true),
            ],
            state,
            'observation',
            'Detail',
            c.id,
          )
        }),
        [
          ['Pelanggan aktif', active.length],
          ['Sampel tersimpan', metrics.length],
          ['LOS terakhir', metrics.filter((m) => m.optic === 'LOS').length],
        ],
        'Menampilkan sampel terakhir yang diterima. Periksa waktunya sebelum menilai gangguan. Data lama ACS saja tidak membuat tiket.',
      )
    }
    case 'Laporan':
      return table(
        ['Laporan', 'Pelanggan', 'Pelaksana', 'Kategori', 'Waktu'],
        reports.map((r) =>
          row(
            r,
            [
              [r.id, r.ticket || 'Non-tiket'],
              customer(r.customer),
              r.author,
              r.category,
              fmt(r.date, true),
            ],
            r.category,
            'reportDetail',
            'Baca',
            r.details,
          ),
        ),
      )
    case 'Sales': {
      const payouts = Object.fromEntries(sales.map((s) => [s.customer, s]))
      const rows = customers
        .filter((c) => c.sales)
        .map((c) => {
          const s = payouts[c.id],
            state = s?.payout
              ? 'Dibayar'
              : s
                ? 'Siap bayar'
                : c.commission
                  ? 'Menunggu'
                  : 'Tanpa komisi'
          return row(
            { ...c, ...s },
            [
              [c.name, c.id],
              people[c.sales],
              c.state,
              rp(s?.amount ?? c.commission),
              state,
            ],
            state,
            s && !s.payout && fin.includes(db.me.role)
              ? 'payout'
              : 'commission',
            s && !s.payout && fin.includes(db.me.role) ? 'Bayar' : 'Detail',
          )
        })
      return table(
        ['Pelanggan', 'Sales', 'Layanan', 'Komisi', 'Status'],
        rows,
        [
          ['Registrasi', rows.length],
          ['Siap bayar', rp(sum(sales.filter((s) => !s.payout)))],
          ['Dibayarkan', rp(sum(sales.filter((s) => s.payout)))],
        ],
        'Komisi nominal tetap satu kali setelah pembayaran pertama. Atur nilai per pelanggan sebelum pelunasan.',
      )
    }
    case 'Pesan':
      return table(
        ['Referensi', 'Tujuan', 'Isi pesan', 'Dibuat', 'Status'],
        notices.map((n) =>
          row(
            n,
            [
              n.entity,
              n.target,
              n.message.split('\n')[0],
              fmt(n.created, true),
              n.archived ? 'Arsip' : 'Draf',
            ],
            n.archived ? 'Arsip' : 'Draf',
            'message',
            'Lihat',
            n.message,
          ),
        ),
        [],
        '500 pesan terbaru. Pengiriman WhatsApp nonaktif. Draf yang kedaluwarsa diarsipkan ketika pembayaran masuk.',
      )
    case 'Akun':
      return table(
        ['Nama', 'Email', 'Peran', 'Akses'],
        users.map((u) =>
          row(
            u,
            [u.name, u.email, u.role, u.enabled ? 'Aktif' : 'Nonaktif'],
            u.enabled ? 'Aktif' : 'Nonaktif',
            u.id !== db.me.id ? 'toggle' : null,
            u.id === db.me.id ? 'Anda' : u.enabled ? 'Nonaktifkan' : 'Aktifkan',
          ),
        ),
      )
    case 'Log':
      return table(
        ['Waktu', 'Pelaksana', 'Aktivitas', 'Referensi'],
        audit.map((a) =>
          row(a, [fmt(a.created, true), a.actor, a.action, a.entity], a.actor),
        ),
        [],
        '500 aktivitas terbaru, waktu Indonesia barat.',
      )
  }
}
