<script setup>
import { computed, ref, watch } from 'vue'
import {
  Search,
  Download,
  ChevronLeft,
  ChevronRight,
  Filter,
} from '@lucide/vue'
import { view } from './views'
import { download, tone, rp, sum } from './format'
const props = defineProps({ page: String, db: Object })
const emit = defineEmits(['open'])
const q = ref(''),
  status = ref(''),
  idx = ref(0)
const data = computed(() => {
  const table = view(props.db, props.page)
  if (props.db.readOnly)
    for (const row of table.rows) {
      if (['toggle', 'retire'].includes(row.form)) {
        row.form = null
        row.action = null
      } else if (row.form) {
        if (row.form === 'payout') row.form = 'commission'
        row.action = 'Detail'
      }
    }
  return table
})
const states = computed(() => [
  ...new Set(data.value.rows.map((r) => r.status).filter(Boolean)),
])
const filtered = computed(() =>
  data.value.rows.filter(
    (r) =>
      (!status.value || status.value === r.status) &&
      [...r.cells.flat(), r.other]
        .join(' ')
        .toLowerCase()
        .includes(q.value.trim().toLowerCase()),
  ),
)
const cashSelection = computed(() => filtered.value.map((r) => r.item))
const size = 12
const shown = computed(() =>
  filtered.value.slice(idx.value * size, (idx.value + 1) * size),
)
watch([q, status], () => (idx.value = 0))
watch(
  () => props.db,
  () => {
    if (!states.value.includes(status.value)) status.value = ''
    if (idx.value * size >= filtered.value.length) idx.value = 0
  },
)
const value = (c) => (Array.isArray(c) ? c[0] : c)
function exportCsv() {
  if (props.page === 'Kas')
    return download(
      'Kas-' + props.db.period,
      [
        'NAME',
        'VIA',
        'A/N',
        'DATE',
        'AMOUNT',
        'AREA',
        'REFERENSI',
        'KATEGORI',
        'TAGIHAN',
        'REKONSILIASI',
      ],
      filtered.value.map(({ item: l }) => {
        return [
          l.pppoe || l.name || l.id,
          l.via,
          l.account,
          l.date,
          l.amount,
          l.area,
          l.reference,
          l.category,
          l.invoice,
          l.reconciled,
        ]
      }),
    )
  download(
    props.page + '-' + props.db.day,
    data.value.columns,
    filtered.value.map((r) =>
      r.cells.map((c) => (Array.isArray(c) ? c.join(' · ') : c)),
    ),
  )
}
</script>
<template>
  <div v-if="data.summary.length" class="panel stats row">
    <div v-for="s of data.summary" :key="s[0]">
      <small>{{ s[0] }}</small><b>{{ s[1] }}</b>
    </div>
  </div>
  <section class="panel listing">
    <div class="bar row wrap">
      <label class="search row"
        ><Search :size="16" /><input
          v-model="q"
          type="search"
          placeholder="Cari di daftar ini…"
          aria-label="Cari di daftar"
      /></label>
      <label class="filter row" v-if="states.length"
        ><Filter :size="15" /><select v-model="status" aria-label="Filter">
          <option value="">Semua</option>
          <option v-for="s of states" :key="s">{{ s }}</option>
        </select></label
      >
      <button
        class="outline row"
        style="margin-left: auto"
        v-if="
          !db.readOnly &&
          db.me.role === 'Finance' &&
          ['Kas', 'Tagihan'].includes(page)
        "
        @click="exportCsv"
        :disabled="!filtered.length"
      >
        <Download :size="15" />Ekspor CSV
      </button>
    </div>
    <p class="note" v-if="data.note">{{ data.note }}</p>
    <p class="note" v-if="page === 'Kas' && (q || status)">
      Hasil filter · {{ cashSelection.length }} transaksi · Bersih
      <b>{{ rp(sum(cashSelection)) }}</b>
    </p>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th v-for="h of data.columns" :key="h">{{ h }}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="r of shown"
            :key="r.item.id || r.item.customer"
            :class="{ inert: !r.form }"
            @click="r.form && emit('open', r.form, r.item)"
          >
            <td v-for="(cell, i) of r.cells" :key="i">
              <span
                v-if="
                  (cell === r.status && page !== 'Log') ||
                  ['Tinggi', 'Kritis', 'LOS', 'Normal'].includes(cell)
                "
                :class="['tag', tone(cell)]"
                >{{ cell }}</span
              >
              <template v-else
                ><component :is="i === 0 ? 'b' : 'span'">{{
                  value(cell) ?? '—'
                }}</component
                ><small v-if="Array.isArray(cell)">{{
                  cell[1]
                }}</small></template
              >
            </td>
            <td class="right">
              <button v-if="r.form" class="text-link">
                {{ r.action }}</button><small v-else>{{ r.action }}</small>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="!shown.length" class="empty">
      {{
        q || status
          ? 'Tidak ada hasil yang cocok.'
          : 'Belum ada data untuk ditampilkan.'
      }}
    </p>
    <div class="pager row">
      <small
        >{{ filtered.length ? idx * size + 1 : 0 }}–{{
          idx * size + shown.length
        }}
        dari {{ filtered.length }}</small
      ><button
        class="icon"
        aria-label="Sebelumnya"
        :disabled="idx === 0"
        @click="idx--"
      >
        <ChevronLeft :size="17" /></button
      ><button
        class="icon"
        aria-label="Selanjutnya"
        :disabled="(idx + 1) * size >= filtered.length"
        @click="idx++"
      >
        <ChevronRight :size="17" />
      </button>
    </div>
  </section>
</template>
