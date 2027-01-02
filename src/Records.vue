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
import { download, tone, rp, sum, labelFor, transactions } from './format'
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
        row.action = row.form === 'trend' ? 'Chart' : 'Details'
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
  if (props.page === 'Cash')
    return download(
      'Cash-flow-' + props.db.period,
      [
        'NAME',
        'VIA',
        'ACCOUNT HOLDER OR CASHIER',
        'DATE',
        'AMOUNT',
        'AREA',
        'REFERENCE',
        'CATEGORY',
        'INVOICE',
        'RECONCILED AT',
      ],
      filtered.value.map(({ item: l }) => {
        return [
          l.pppoe || l.name || l.id,
          labelFor(l.via),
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
  <div v-if="data.summary.length" class="stats row">
    <div v-for="s of data.summary" :key="s[0]">
      <small>{{ s[0] }}</small><b>{{ s[1] }}</b>
    </div>
  </div>
  <section v-if="page === 'Petty' && db.balances.length" class="panel listing">
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Custodian</th>
            <th>Opening</th>
            <th>Cash in</th>
            <th>Cash out</th>
            <th>Closing</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="b of db.balances" :key="b.name" class="inert">
            <td>{{ b.name }}</td>
            <td>{{ rp(b.opening) }}</td>
            <td>{{ rp(b.incoming) }}</td>
            <td>{{ rp(b.outgoing) }}</td>
            <td>{{ rp(b.balance) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
  <section class="panel listing">
    <div class="bar row wrap">
      <label class="search row"
        ><Search :size="16" /><input
          v-model="q"
          type="search"
          placeholder="Search this list…"
          aria-label="Search this list"
      /></label>
      <label class="filter row" v-if="states.length"
        ><Filter :size="15" /><select v-model="status" aria-label="Filter">
          <option value="">All</option>
          <option v-for="s of states" :key="s">{{ s }}</option>
        </select></label
      >
      <button
        class="secondary-action row"
        style="margin-left: auto"
        v-if="
          !db.readOnly &&
          db.me.role === 'Finance' &&
          ['Cash', 'Invoices', 'Statements', 'Bills', 'Petty'].includes(page)
        "
        @click="exportCsv"
        :disabled="!filtered.length"
      >
        <Download :size="15" />Export CSV
      </button>
    </div>
    <p class="note" v-if="data.note">{{ data.note }}</p>
    <p class="note" v-if="page === 'Cash' && (q || status)">
      Filtered results · {{ transactions(cashSelection.length) }} · Net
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
                  ['High', 'Critical', 'LOS', 'Normal'].includes(cell)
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
      {{ q || status ? 'No matching records.' : 'No records to display.' }}
    </p>
    <div class="pager row">
      <small
        >{{ filtered.length ? idx * size + 1 : 0 }}–{{
          idx * size + shown.length
        }}
        of {{ filtered.length }}</small
      ><button
        class="icon"
        aria-label="Previous page"
        :disabled="idx === 0"
        @click="idx--"
      >
        <ChevronLeft :size="17" /></button
      ><button
        class="icon"
        aria-label="Next page"
        :disabled="(idx + 1) * size >= filtered.length"
        @click="idx++"
      >
        <ChevronRight :size="17" />
      </button>
    </div>
  </section>
</template>
