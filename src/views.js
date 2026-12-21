import { fmt, rp, duration, sum } from './format.js'
import {
  LayoutDashboard,
  Users,
  ReceiptText,
  Wallet,
  ClipboardList,
  RadioTower,
  Router,
  NotebookText,
  BadgePercent,
  MessagesSquare,
  ShieldCheck,
  History,
} from '@lucide/vue'
const fin = ['Finance'],
  ops = ['NOCC'],
  all = [...fin, 'Sales']
export const pages = [
  ['Layanan', 'Layanan saya', RadioTower, ['Customer'], 'Pelanggan'],
  ['Invoice', 'Tagihan saya', ReceiptText, ['Customer'], 'Pelanggan'],
  [
    'Gangguan',
    'Tiket saya',
    ClipboardList,
    ['Customer'],
    'Pelanggan',
    'Lapor gangguan',
    'complaint',
  ],
  ['Tugas', 'Tugas saya', ClipboardList, ['Teknisi'], 'Lapangan'],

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
  ['Router', 'Perangkat jaringan', Router, ops, 'Operasional'],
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
  ['Pesan', 'Notifikasi', MessagesSquare, [...fin, ...ops], 'Sistem'],
  [
    'Akun',
    'Akun pengguna',
    ShieldCheck,
    ['Admin'],
    'Sistem',
    'Tambah akun',
    'user',
  ],
  [
    'Paket',
    'Katalog paket',
    ReceiptText,
    ['Admin'],
    'Sistem',
    'Tambah paket',
    'plan',
  ],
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
    case 'Layanan':
      return table(
        ['Nomor layanan', 'Pelanggan', 'Paket', 'Tarif bulanan', 'Status'],
        customers.map((c) =>
          row(c, [c.id, c.name, c.plan, rp(c.price), c.state], c.state),
        ),
        [
          [
            'Tagihan belum lunas',
            rp(
              sum(
                invoices.filter((i) => !i.payment),
                'price',
              ),
            ),
          ],
          ['Tiket terbuka', tickets.filter((t) => !t.closed).length],
        ],
        'Buka Tagihan saya untuk melihat riwayat pembayaran atau Tiket saya untuk melaporkan gangguan.',
      )
    case 'Gangguan':
      return table(
        ['Nomor tiket', 'Jenis', 'Dibuka', 'Status', 'Selesai'],
        tickets.map((t) =>
          row(
            t,
            [
              t.id,
              { PSB: 'Pemasangan', GGN: 'Gangguan', MTC: 'Pemeliharaan' }[
                t.kind
              ],
              fmt(t.created, true),
              t.status,
              fmt(t.closed, true),
            ],
            t.status,
          ),
        ),
      )
    case 'Invoice':
      return table(
        ['Tagihan', 'Periode', 'Jatuh tempo', 'Total', 'Status'],
        invoices.map((i) =>
          row(
            i,
            [i.id, i.period, fmt(i.due), rp(i.price), i.status],
            i.status,
            'invoice',
            'Detail',
          ),
        ),
      )
    case 'Paket':
      return table(
        ['Paket', 'Tarif bulanan', 'Status'],
        (db.plans || []).map((p) =>
          row(
            p,
            [p.name, rp(p.price), p.enabled ? 'Aktif' : 'Nonaktif'],
            p.enabled ? 'Aktif' : 'Nonaktif',
            p.enabled ? 'retire' : null,
            p.enabled ? 'Nonaktifkan' : '',
          ),
        ),
        [],
        'Paket aktif dapat dipilih Sales. Perubahan katalog tidak mengubah langganan yang sudah berjalan.',
      )
    case 'Pelanggan':
      return table(
        [
          'Nama pelanggan',
          ...(db.me.role === 'Sales' ? [] : ['PPPoE']),
          'Area',
          'Paket',
          'Tarif / bulan',
          'Status',
        ],
        customers.map((c) =>
          row(
            c,
            [
              [c.name, c.id],
              ...(db.me.role === 'Sales' ? [] : [c.pppoe]),
              c.area,
              c.plan,
              rp(c.price),
              c.state,
            ],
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
              [l.id, l.name || l.category],
              fmt(l.date),
              l.via,
              l.account,
              rp(l.amount),
              l.reconciled ? 'Cocok' : 'Belum',
            ],
            l.reconciled ? 'Cocok' : 'Belum',
            'receipt',
            'Detail',
            [l.invoice, l.reference, l.customer, l.area, l.pppoe, l.name].join(
              ' ',
            ),
          ),
        ),
        [
          ['Masuk', rp(sum(ledger.filter((l) => l.amount > 0)))],
          ['Keluar', rp(-sum(ledger.filter((l) => l.amount < 0)))],
          ['Arus kas bersih', rp(sum(ledger))],
        ],
        'Kas berdasarkan tanggal transaksi. Filter nama petugas untuk memeriksa setoran tunai.',
      )
    case 'Tugas':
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
    case 'Router': {
      const speed = (n) =>
        n == null
          ? '—'
          : (n / 1e6).toLocaleString('id-ID', { maximumFractionDigits: 2 }) +
            ' Mbps'
      return table(
        [
          'Perangkat',
          'Lokasi',
          'Uptime hardware',
          'RX',
          'TX',
          'Sampel',
          'Kondisi data',
        ],
        db.routers.map((r) => {
          const state = !r.sampled
            ? 'Tanpa data'
            : Date.now() - Date.parse(r.sampled) > 300000
              ? 'Kedaluwarsa'
              : 'Terkini'
          return row(
            { ...r, id: r.name },
            [
              r.name,
              r.site,
              duration(r.uptime),
              speed(r.rx),
              speed(r.tx),
              fmt(r.sampled, true),
              state,
            ],
            state,
          )
        }),
        [],
        db.demo
          ? 'Data simulasi untuk router. Uptime hardware dihitung sejak router menyala.'
          : 'Data dari item Zabbix yang dipetakan. Data lebih dari 5 menit ditandai kedaluwarsa.',
      )
    }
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
          'Inform ACS',
          'Sampel terakhir',
        ],
        active.map((c) => {
          const m = mindex[c.id] || {}
          const state = m.maintenance
            ? 'Maintenance'
            : m.sampled && Date.now() - Date.parse(m.sampled) > 360000
              ? 'Kedaluwarsa'
              : m.ppp || 'Unknown'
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
              m.lastInform
                ? [
                    fmt(m.lastInform, true),
                    Date.now() - Date.parse(m.lastInform) > 3300000
                      ? 'Periksa ACS'
                      : '',
                  ]
                : null,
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
                ? s.reconciled
                  ? 'Siap bayar'
                  : 'Menunggu rekonsiliasi'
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
            s?.reconciled && !s.payout && fin.includes(db.me.role)
              ? 'payout'
              : 'commission',
            s?.reconciled && !s.payout && fin.includes(db.me.role)
              ? 'Bayar'
              : 'Detail',
          )
        })
      return table(
        ['Pelanggan', 'Sales', 'Layanan', 'Komisi', 'Status'],
        rows,
        [
          ['Registrasi', rows.length],
          [
            'Siap bayar',
            rp(sum(sales.filter((s) => s.reconciled && !s.payout))),
          ],
          ['Dibayarkan', rp(sum(sales.filter((s) => s.payout)))],
        ],
        'Komisi bisa dicairkan setelah petugas kedua memeriksa penerimaan pertama.',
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
            [
              u.name,
              u.email,
              [
                u.role,
                u.customerRef || [u.area, u.site].filter(Boolean).join(' · '),
              ],
              u.enabled ? 'Aktif' : 'Nonaktif',
            ],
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
