// Keep API values and stored records stable. Only translate known system fields,
// never names, addresses, service plans or free-text reports.
const labels = new Map(
  Object.entries({
    Teknisi: 'Technician',
    Partner: 'External sales',
    Aktif: 'Active',
    Nonaktif: 'Inactive',
    Suspend: 'Suspended',
    Pemasangan: 'Pending installation',
    Lunas: 'Paid',
    Terlambat: 'Overdue',
    Janji: 'Payment promised',
    Carryover: 'Carried forward',
    Baru: 'New',
    Diproses: 'In progress',
    Menunggu: 'On hold',
    Verifikasi: 'Awaiting review',
    Selesai: 'Completed',
    Tinggi: 'High',
    Kritis: 'Critical',
    Masuk: 'Cash in',
    Keluar: 'Cash out',
    Simulasi: 'Simulation',
    Registrasi: 'Registration',
    Pelanggan: 'Customer',
    Teknis: 'Technical team',
    Keuangan: 'Finance',
    PSB: 'Installation',
    GGN: 'Service issue',
    MTC: 'Maintenance',
  }),
)
export const labelFor = (value) => labels.get(value) ?? value
export const choices = (values) =>
  values.map((value) => ({ title: labelFor(value), value }))
