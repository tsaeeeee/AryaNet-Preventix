<script setup>
import { ref, computed } from 'vue'
import { X, Printer, Copy, ExternalLink } from '@lucide/vue'
import { api, rp, month, fmt, duration } from './format'
const props = defineProps({ db: Object, kind: String, item: Object })
const emit = defineEmits(['close', 'open', 'saved'])
const k = props.kind,
  r = props.item || {},
  db = props.db
const edit = !!r.id,
  noc = db.me.role === 'NOCC',
  tech = db.me.role === 'Teknisi',
  sales = db.me.role === 'Sales',
  fin = db.me.role === 'Finance'
const busy = ref(false),
  error = ref(''),
  copied = ref(false)
const f = ref({
  date: db.day,
  state: db.me.role === 'Sales' ? 'Pemasangan' : 'Aktif',
  dueDay: 10,
  commission: 0,
  sales: null,
  via: 'BCA',
  direction: 'Keluar',
  priority: 'Normal',
  kind: 'GGN',
  role: 'Teknisi',
  optic: 'Unknown',
  ppp: 'Unknown',
  ...(['customer', 'ticket', 'observation'].includes(k)
    ? { ...r, pppoe: r.pppoe || '' }
    : {}),
  ...(k === 'payment'
    ? { invoice: r.id, amount: r.price }
    : k === 'followup'
      ? { status: r.followup, promised: r.promised || db.day }
      : k === 'ticket'
        ? {
            status:
              r.status === 'Verifikasi' && noc
                ? 'Selesai'
                : r.status === 'Baru'
                  ? 'Diproses'
                  : r.status,
            technician: r.technician || null,
            cause: r.cause || '',
            resolution: r.resolution || '',
          }
        : k === 'observation'
          ? { maintenance: !!r.maintenance }
          : {}),
})
const c = computed(() =>
  db.customers.find((c) => c.id === f.value.customer || c.id === r.customer),
)
const titles = {
  customer: edit ? 'Detail pelanggan' : 'Pelanggan baru',
  invoice: 'Tagihan pelanggan',
  payment: 'Verifikasi pembayaran',
  cash: 'Catat transaksi',
  cycle: 'Terbitkan tagihan',
  followup: 'Tindak lanjut',
  receipt: 'Detail transaksi',
  newTicket: 'Tiket baru',
  ticket: 'Tiket teknis',
  report: 'Laporan non-tiket',
  reportDetail: 'Laporan teknis',
  observation: 'Sampel jaringan',
  user: 'Tambah akun pengguna',
  plan: 'Tambah paket',
  retire: 'Nonaktifkan paket',
  complaint: 'Lapor gangguan',
  toggle: 'Akses akun',
  message: 'Pratinjau notifikasi',
  payout: 'Bayar komisi',
  commission: 'Detail komisi',
  simulate: 'Simulasi pembayaran',
}
const path = {
  customer: edit ? 'customers/' + r.id : 'customers',
  payment: 'payments',
  cash: 'cash',
  cycle: 'cycle',
  followup: 'followup/' + r.id,
  receipt: 'reconcile/' + r.id,
  newTicket: 'tickets',
  ticket: 'tickets/' + r.id,
  report: 'reports',
  observation: 'observations',
  user: 'users',
  plan: 'plans',
  retire: 'plans/' + r.id + '/retire',
  complaint: 'complaints',
  toggle: 'users/' + r.id + '/toggle',
  payout: 'payout/' + r.id,
  simulate: 'simulate/' + r.id,
}
const readonly =
  db.readOnly ||
  (k === 'ticket' &&
    (!!r.closed ||
      (tech && (r.status === 'Verifikasi' || r.technician !== db.me.id)))) ||
  (k === 'customer' && edit && !fin) ||
  (k === 'receipt' && (r.reconciled || !r.maker || r.maker === db.me.id))
const label =
  {
    payment: 'Konfirmasi lunas',
    retire: 'Nonaktifkan',
    complaint: 'Kirim laporan',
    cycle: 'Jalankan',
    receipt: 'Tandai cocok',
    simulate: 'Simulasikan lunas',
    newTicket: 'Buat tiket',
    payout: 'Catat pembayaran',
    toggle: r.enabled ? 'Nonaktifkan' : 'Aktifkan',
    observation: 'Simpan sampel',
  }[k] || 'Simpan'
const options = (roles) =>
  db.users
    .filter((u) => u.enabled && roles.includes(u.role))
    .map((u) => ({ title: u.name, value: u.id }))
const customers = db.customers.map((c) => ({
  title: c.id + ' · ' + c.name,
  value: c.id,
}))
const terminal = ['waiting', 'open'].includes(r.checkout)
function print() {
  window.print()
}
async function copy() {
  try {
    await navigator.clipboard.writeText(r.message)
    copied.value = true
  } catch {
    error.value = 'Pilih teks dan salin secara manual.'
  }
}
async function submit(endpoint = path[k]) {
  if (busy.value || !endpoint || readonly) return
  if (['cash', 'payment', 'payout'].includes(k) && !f.value.confirm) return
  busy.value = true
  error.value = ''
  try {
    const payload =
      k === 'complaint' ? { title: f.value.title } : { ...f.value }
    if (k === 'user') {
      if (payload.role !== 'Customer') delete payload.customerRef
      if (payload.role !== 'NOCC') {
        delete payload.area
        delete payload.site
      }
      if (!payload.site?.trim()) delete payload.site
    }
    for (const key of [
      'price',
      'commission',
      'dueDay',
      'amount',
      'deviceUptime',
      'sessionUptime',
      'temp',
      'rx',
    ])
      if (key in payload)
        payload[key] =
          payload[key] === '' || payload[key] == null
            ? null
            : Number(payload[key])
    if (k === 'observation')
      payload.lastInform =
        payload.informMinutes !== '' && payload.informMinutes != null
          ? new Date(
              Date.now() - Number(payload.informMinutes) * 60000,
            ).toISOString()
          : r.lastInform
    if (k === 'invoice')
      Object.keys(payload).forEach((key) => delete payload[key])
    const res = await api(endpoint, payload)
    emit('saved', res, k)
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <v-dialog
    :model-value="true"
    :persistent="busy"
    :max-width="['customer', 'ticket', 'observation'].includes(k) ? 680 : 530"
    @update:model-value="!$event && emit('close')"
  >
    <form class="modal" @submit.prevent="submit()">
      <header class="space row">
        <h2>{{ titles[k] }}</h2>
        <button
          class="icon"
          type="button"
          aria-label="Tutup"
          :disabled="busy"
          @click="emit('close')"
        >
          <X :size="19" />
        </button>
      </header>
      <div class="body">
        <template v-if="k === 'customer'">
          <div v-if="edit" class="note">
            {{ r.id }} · Terdaftar {{ fmt(r.created) }}
          </div>
          <fieldset class="fields" :disabled="readonly">
            <v-text-field v-model="f.name" label="Nama pelanggan" required />
            <v-text-field
              v-model="f.phone"
              label="WhatsApp"
              placeholder="08…"
              type="tel"
              required
            />
            <v-text-field v-model="f.area" label="Area" required />
            <v-text-field
              v-if="fin"
              v-model="f.pppoe"
              label="PPPoE (opsional)"
            />
            <v-text-field
              class="wide"
              v-model="f.address"
              label="Alamat instalasi"
            />
            <template v-if="sales && !edit">
              <v-select
                class="wide"
                label="Paket aktif"
                v-model="f.planId"
                :items="
                  db.plans.map((p) => ({
                    title: p.name + ' · ' + rp(p.price),
                    value: p.id,
                  }))
                "
                no-data-text="Belum ada paket aktif"
              />
              <p v-if="!db.plans.length" class="wide note">
                Minta Admin menambahkan paket terlebih dahulu.
              </p>
            </template>
            <template v-else>
              <v-text-field
                v-model="f.plan"
                label="Nama paket"
                placeholder="Rumah 25 Mbps"
                required
              />
              <v-text-field
                v-model="f.price"
                label="Tarif bulanan (Rp)"
                type="number"
                min="1"
                required
              />
            </template>
            <v-text-field
              v-model="f.dueDay"
              label="Tanggal jatuh tempo"
              type="number"
              min="1"
              max="31"
              required
            />
            <v-select
              v-model="f.state"
              label="Status"
              :readonly="!fin || r.state === 'Pemasangan'"
              :items="
                edit
                  ? ['Aktif', 'Suspend', 'Nonaktif', 'Pemasangan'].filter(
                      (s) =>
                        r.state === 'Pemasangan'
                          ? s === 'Pemasangan'
                          : s !== 'Pemasangan',
                    )
                  : ['Aktif', 'Pemasangan']
              "
            />
            <template v-if="fin">
              <v-select
                v-model="f.sales"
                label="Sales (opsional)"
                :items="options(['Sales'])"
                clearable
              />
              <v-text-field
                v-model="f.commission"
                label="Komisi sekali bayar (Rp)"
                min="0"
                type="number"
                required
              />
            </template>
          </fieldset>
          <p class="note">
            {{
              f.state === 'Pemasangan'
                ? 'Tiket PSB dibuat saat registrasi. Tagihan pertama terbit setelah PSB selesai.'
                : edit
                  ? 'Perubahan tarif berlaku untuk tagihan berikutnya. Status hanya berlaku di Preventix.'
                  : 'Tagihan bulan ini langsung terbit dengan tarif penuh.'
            }}
          </p>
        </template>
        <template v-if="k === 'invoice'">
          <article class="invoice">
            <div class="row space">
              <b>AryaNet / Preventix</b><span>{{ r.status }}</span>
            </div>
            <h2>{{ r.id }}</h2>
            <p>{{ r.name }} · {{ r.customer }}</p>
            <dl>
              <dt>Periode</dt>
              <dd>{{ month(r.period) }}</dd>
              <dt>Terbit</dt>
              <dd>{{ fmt(r.issued) }}</dd>
              <dt>Jatuh tempo</dt>
              <dd>{{ fmt(r.due) }}</dd>
              <dt>{{ r.plan }}</dt>
              <dd>{{ rp(r.price) }}</dd>
            </dl>
            <div class="row space">
              <b>Total</b><strong>{{ rp(r.price) }}</strong>
            </div>
            <p v-if="r.payment">
              Lunas via {{ r.via }} · {{ fmt(r.paidOn) }}<br />{{ r.payment }}
            </p>
            <p v-else-if="r.promised">Janji bayar {{ fmt(r.promised) }}</p>
            <small v-if="db.demo">SIMULASI • Dokumen uji</small>
          </article>
          <div class="row wrap no-print">
            <button class="outline row" type="button" @click="print">
              <Printer :size="15" />Cetak
            </button>
            <template v-if="fin && !db.readOnly && !r.payment">
              <button
                class="outline"
                type="button"
                @click="emit('open', 'followup', r)"
              >
                Tindak lanjut
              </button>
              <button
                v-if="db.demo && !terminal"
                class="outline"
                type="button"
                @click="emit('open', 'simulate', r)"
              >
                Simulasi
              </button>
              <button
                v-if="db.sandbox && !terminal"
                class="outline"
                type="button"
                :disabled="busy"
                @click="submit('checkout/' + r.id)"
              >
                Buat link sandbox
              </button>
              <a
                v-if="r.url && r.checkout === 'open'"
                :href="r.url"
                target="_blank"
                rel="noreferrer"
                class="outline row"
                >Buka sandbox <ExternalLink :size="14"
              /></a>
              <button
                v-if="terminal"
                class="outline"
                type="button"
                @click="submit('refresh/' + r.id)"
                :disabled="busy"
              >
                Cek pembayaran
              </button>
            </template>
          </div>
        </template>
        <template v-if="k === 'cycle'">
          <p>
            Terbitkan tagihan {{ month(db.day.slice(0, 7)) }} untuk pelanggan
            aktif yang belum ditagih. Periode yang sudah terbit tidak akan
            diubah.
          </p>
        </template>
        <template v-if="k === 'simulate'"
          ><p>
            Simulasikan penerimaan sebesar <b>{{ rp(r.price) }}</b> untuk
            {{ r.id }} di database demo? Tidak ada uang yang ditransfer.
          </p></template
        >
        <template v-if="k === 'followup'">
          <p>{{ r.id }} · {{ r.name }}</p>
          <v-select
            label="Status penagihan"
            v-model="f.status"
            :items="['Outstanding', 'Janji', 'Carryover']"
          />
          <v-text-field
            v-if="f.status === 'Janji'"
            v-model="f.promised"
            label="Tanggal janji"
            type="date"
            :min="db.day"
            required
          />
        </template>
        <template v-if="k === 'payment' || k === 'cash' || k === 'payout'">
          <p v-if="k === 'payment'">
            {{ r.id }} · {{ r.name }} · <b>{{ rp(r.price) }}</b>
          </p>
          <p v-if="k === 'payout'">
            {{ db.users.find((u) => u.id === r.sales)?.name }} · {{ r.id }} ·
            <b>{{ rp(r.amount) }}</b>
          </p>
          <template v-if="k === 'cash'">
            <p class="note">
              Untuk pembayaran langganan, buka tagihan pelanggan agar piutang
              ikut diperbarui.
            </p>
            <v-select
              label="Jenis"
              :items="['Masuk', 'Keluar']"
              v-model="f.direction"
            />
            <v-text-field
              label="Kategori / keterangan"
              required
              v-model="f.category"
            />
          </template>
          <v-text-field
            v-if="k !== 'payout'"
            label="Jumlah (Rp)"
            v-model="f.amount"
            type="number"
            min="1"
            required
          />
          <div class="fields">
            <v-select
              label="Via"
              v-model="f.via"
              :items="['BCA', 'BCA QRIS', 'Mandiri', 'Cash']"
            />
            <v-text-field
              label="Tanggal"
              v-model="f.date"
              type="date"
              :max="db.day"
              :min="r.issued"
              required
            />
          </div>
          <v-text-field
            label="Atas nama / petugas"
            v-model="f.account"
            required
          />
          <v-text-field
            label="Referensi unik / nomor bukti"
            v-model="f.reference"
            required
          />
          <v-checkbox
            density="compact"
            label="Bukti transaksi sudah saya periksa"
            v-model="f.confirm"
            hide-details
          />
        </template>
        <template v-if="k === 'receipt'">
          <h2>{{ rp(r.amount) }} · {{ r.via }}</h2>
          <p>{{ r.id }} · {{ r.category }}</p>
          <dl>
            <dt>Tanggal</dt>
            <dd>{{ fmt(r.date) }}</dd>
            <template v-if="r.customer"
              ><dt>Pelanggan</dt>
              <dd>{{ r.name || r.customer }} · {{ r.area }}</dd></template
            >
            <dt>Atas nama</dt>
            <dd>{{ r.account }}</dd>
            <dt>Referensi</dt>
            <dd>{{ r.reference }}</dd>
            <dt>Tagihan</dt>
            <dd>{{ r.invoice || '—' }}</dd>
            <dt>Dicatat oleh</dt>
            <dd>{{ r.verifiedBy }}</dd>
            <dt>Rekonsiliasi</dt>
            <dd>{{ fmt(r.reconciled, true) }}</dd>
          </dl>
          <p v-if="r.checkedBy" class="note">
            Diperiksa oleh {{ r.checkedBy }} (#{{ r.checker }})
          </p>
          <p v-else-if="!r.reconciled && !r.maker" class="note">
            Identitas pencatat belum terverifikasi. Perlu pemeriksaan data
            sumber.
          </p>
          <p v-else-if="!r.reconciled && r.maker === db.me.id" class="note">
            Petugas Finance lain harus memeriksa transaksi yang kamu catat.
          </p>
          <p v-else-if="!r.reconciled" class="note">
            Tandai cocok setelah membandingkan dengan mutasi bank atau setoran
            tunai.
          </p>
        </template>
        <template v-if="['newTicket', 'observation', 'report'].includes(k)">
          <v-autocomplete
            label="Pelanggan"
            :items="customers"
            v-model="f.customer"
            :readonly="!!r.customer"
            no-data-text="Pelanggan tidak ditemukan"
          />
        </template>
        <template v-if="k === 'newTicket'">
          <v-select
            label="Jenis tiket"
            :items="[
              { title: 'Gangguan', value: 'GGN' },
              { title: 'Pemeliharaan', value: 'MTC' },
            ]"
            v-model="f.kind"
          />
          <v-select
            label="Prioritas"
            v-model="f.priority"
            :items="['Normal', 'Tinggi', 'Kritis']"
          />
          <v-text-field
            v-model="f.title"
            label="Ringkasan kendala"
            maxlength="120"
            required
          />
        </template>
        <template v-if="k === 'ticket'">
          <b>{{ r.id }} · {{ r.title }}</b>
          <p>
            {{
              [c.name, c.phone, c.area, c.address || c.pppoe, c.plan]
                .filter(Boolean)
                .join(' · ')
            }}
          </p>
          <p class="note">
            {{ r.source }} · {{ fmt(r.created, true)
            }}{{
              r.closed
                ? ' → ' +
                  fmt(r.closed, true) +
                  ' · ' +
                  duration(
                    (Date.parse(r.closed) - Date.parse(r.created)) / 1000,
                  )
                : ''
            }}
          </p>
          <div class="fields">
            <v-select
              label="Pelaksana"
              v-model="f.technician"
              :readonly="!noc || !!readonly || f.status === 'Selesai'"
              :items="options(['Teknisi'])"
            />
            <v-select
              label="Status"
              v-model="f.status"
              :readonly="!!readonly"
              :items="[
                'Diproses',
                'Menunggu',
                ...(tech
                  ? ['Verifikasi']
                  : r.status === 'Verifikasi'
                    ? ['Selesai']
                    : []),
              ]"
            />
          </div>
          <v-text-field
            v-if="r.kind === 'GGN'"
            label="Penyebab"
            v-model="f.cause"
            :readonly="noc || !!readonly"
            :required="f.status === 'Verifikasi'"
          />
          <v-textarea
            label="Tindakan / hasil pekerjaan"
            v-model="f.resolution"
            rows="3"
            :readonly="noc || !!readonly"
            :required="f.status === 'Verifikasi'"
          />
          <p v-if="!r.closed && !db.readOnly" class="note">
            {{
              tech
                ? 'Pilih Verifikasi setelah pekerjaan selesai. NOCC akan memeriksa laporan.'
                : 'Tugaskan teknisi. Status Selesai tersedia setelah teknisi menyerahkan laporan.'
            }}
          </p>
          <p v-if="r.kind === 'PSB' && !r.closed" class="note">
            Menyelesaikan PSB akan mengaktifkan layanan dan membuat tagihan
            pertama.
          </p>
        </template>
        <template v-if="k === 'observation'">
          <p class="note">
            {{
              r.sampled
                ? 'Sampel terakhir ' +
                  fmt(r.sampled, true) +
                  ' · Inform ' +
                  fmt(r.lastInform, true)
                : 'Masukkan pengamatan terbaru dari perangkat.'
            }}<br />PPPoE offline dan LOS yang bertahan 5 menit dalam beberapa
            sampel bisa membuat tiket.
          </p>
          <div class="fields">
            <v-select
              label="Sesi PPPoE"
              v-model="f.ppp"
              :items="['Online', 'Offline', 'Unknown']"
            />
            <v-select
              label="Optik"
              v-model="f.optic"
              :items="['Normal', 'LOS', 'Unknown']"
            />
            <v-text-field
              label="RX (dBm)"
              v-model="f.rx"
              type="number"
              step="any"
            />
            <v-text-field
              label="Suhu (°C)"
              v-model="f.temp"
              type="number"
              step="any"
            />
            <v-text-field
              label="Uptime perangkat (detik)"
              v-model="f.deviceUptime"
              type="number"
              min="0"
            />
            <v-text-field
              label="Uptime sesi (detik)"
              v-model="f.sessionUptime"
              type="number"
              min="0"
            />
            <v-text-field
              label="Usia Inform (menit)"
              v-model="f.informMinutes"
              type="number"
              min="0"
            />
            <v-checkbox
              label="Maintenance"
              v-model="f.maintenance"
              hide-details
            />
          </div>
        </template>
        <template v-if="k === 'report'">
          <v-text-field label="Jenis pekerjaan" v-model="f.category" required />
          <v-textarea
            label="Rincian pekerjaan"
            v-model="f.details"
            rows="4"
            required
          />
        </template>
        <template v-if="k === 'reportDetail'"
          ><b>{{ r.ticket || r.id }} · {{ r.category }}</b>
          <p>{{ c.name }} · {{ r.author }} · {{ fmt(r.date, true) }}</p>
          <p class="pre">{{ r.details }}</p></template
        >
        <template v-if="k === 'commission'"
          ><b>{{ r.name }} · {{ rp(r.commission) }}</b>
          <p>Pembayaran pertama · {{ r.receipt || '—' }}</p>
          <p>Bukti komisi · {{ r.payout || '—' }}</p></template
        >
        <template v-if="k === 'message'">
          <small
            >{{ r.target }} · {{ fmt(r.created, true) }} · Tidak dikirim</small
          >
          <p class="pre message">{{ r.message }}</p>
          <button type="button" class="outline row" @click="copy">
            <Copy :size="16" />{{ copied ? 'Tersalin' : 'Salin teks' }}
          </button>
        </template>
        <template v-if="k === 'complaint'">
          <p class="note">
            Laporan untuk layanan {{ db.me.customerRef }}. Jangan cantumkan kata
            sandi atau PIN.
          </p>
          <v-text-field
            label="Ringkasan gangguan"
            maxlength="120"
            v-model="f.title"
            required
          />
        </template>
        <template v-if="k === 'plan'">
          <v-text-field
            v-model="f.name"
            maxlength="90"
            label="Nama paket"
            required
          />
          <v-text-field
            type="number"
            min="1"
            v-model="f.price"
            label="Tarif bulanan (Rp)"
            required
          />
        </template>
        <p v-if="k === 'retire'">
          {{ r.name }} tidak akan tersedia untuk pendaftaran baru. Pelanggan
          lama tetap memakai paketnya.
        </p>
        <template v-if="k === 'user'">
          <v-text-field v-model="f.name" label="Nama" required />
          <v-text-field v-model="f.email" label="Email" type="email" required />
          <v-select
            v-model="f.role"
            label="Peran"
            :items="[
              'Admin',
              'Finance',
              'NOCC',
              'Teknisi',
              'Sales',
              'Customer',
            ]"
          />
          <template v-if="f.role === 'NOCC'">
            <v-text-field label="Area pelanggan" v-model="f.area" required />
            <v-text-field label="Site router (opsional)" v-model="f.site" />
            <p class="note">
              Gunakan nama persis seperti di data pelanggan dan Zabbix.
              Kosongkan site untuk menutup akses router.
            </p>
          </template>
          <template v-if="f.role === 'Customer'">
            <v-autocomplete
              label="Layanan pelanggan"
              v-model="f.customerRef"
              :items="customers"
            />
            <p class="note">
              Pastikan identitas pemilik sesuai. Akun ini akan melihat seluruh
              riwayat tagihan layanan tersebut.
            </p>
          </template>
          <v-text-field
            v-model="f.password"
            label="Kata sandi (minimal 12 karakter)"
            type="password"
            autocomplete="new-password"
            minlength="12"
            required
          />
        </template>
        <template v-if="k === 'toggle'"
          ><p>
            {{ r.enabled ? 'Nonaktifkan' : 'Aktifkan' }} akun {{ r.name }}?
            Semua sesi akun ini akan ditutup.
            <button
              v-if="r.enabled && !db.readOnly"
              type="button"
              class="outline"
              :disabled="busy"
              @click="submit('users/' + r.id + '/revoke')"
            >
              Cabut sesi saja
            </button>
          </p></template
        >
        <p v-if="error" class="red" role="alert">{{ error }}</p>
      </div>
      <footer class="row">
        <v-btn variant="text" :disabled="busy" @click="emit('close')">{{
          readonly || !path[k] ? 'Tutup' : 'Batal'
        }}</v-btn>
        <v-btn
          v-if="
            k === 'invoice' && fin && !db.readOnly && !r.payment && !terminal
          "
          color="primary"
          @click="emit('open', 'payment', r)"
          >Catat pembayaran</v-btn
        >
        <v-btn
          v-if="path[k] && !readonly"
          color="primary"
          :loading="busy"
          :disabled="['cash', 'payment', 'payout'].includes(k) && !f.confirm"
          type="submit"
          >{{ label }}</v-btn
        >
      </footer>
    </form>
  </v-dialog>
</template>
