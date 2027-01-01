<script setup>
import { ref, computed } from 'vue'
import { api, fmt, rp, download } from './format.js'
import {
  ChevronDown,
  FileDown,
  LockKeyhole,
  CalendarClock,
  History,
  FileUp,
  Undo2,
} from '@lucide/vue'
const props = defineProps({ db: Object, page: String })
const emit = defineEmits(['refresh'])
const busy = ref(false),
  error = ref(''),
  success = ref(''),
  preview = ref(null),
  csv = ref(''),
  reason = ref(''),
  target = ref(''),
  slip = ref(null),
  windowForm = ref({ customer: null })
const change = ref('Revise')
const fields = {
  base: 'Base pay',
  allowance: 'Allowances',
  extra: 'Overtime / bonus',
  deduction: 'Deductions',
}
const action = computed(() =>
  props.page === 'Cash' ? 'Reverse' : props.db.closed ? 'Reopen' : 'Close',
)
const history = computed(
  () =>
    props.db.approvals?.filter((a) =>
      props.page === 'Cash' ? a.action === 'Reverse' : a.action !== 'Reverse',
    ) || [],
)
const choices = computed(() =>
  props.db.ledger
    .filter((l) => !l.reversedBy && !l.originalCategory)
    .map((l) => ({
      title: l.id + ' · ' + l.reference + ' · ' + rp(l.amount),
      value: l.id,
    })),
)
const report = computed(() => props.db.profit)
const template = [
  'NAME',
  'VIA',
  'ACCOUNT HOLDER OR CASHIER',
  'DATE',
  'AMOUNT',
  'AREA',
  'REFERENCE',
  'CATEGORY',
]
const net = computed(() => {
  const s = slip.value
  return +s.base + +s.allowance + +s.extra - s.deduction
})
async function file(e) {
  preview.value = null
  csv.value = ''
  error.value = ''
  const f = e.target.files[0]
  if (!f) return
  if (f.size > 250000) {
    error.value = 'Select a CSV under 250 KB.'
    return
  }
  csv.value = await f.text()
  await run('cash-import', { csv: csv.value })
}
async function run(path, body) {
  if (busy.value || props.db.readOnly) return
  busy.value = true
  error.value = ''
  success.value = ''
  try {
    const r = await api(path, body)
    if (r.rows) {
      preview.value = r
      return
    }
    success.value = r.count
      ? 'Imported ' + r.count + (r.count === 1 ? ' entry.' : ' entries.')
      : 'Saved · ' + (r.result || r.id || 'Updated')
    preview.value = null
    csv.value = ''
    target.value = ''
    reason.value = ''
    slip.value = null
    windowForm.value = { customer: null }
    emit('refresh')
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}
function saveSlip() {
  const s = slip.value
  run('payroll/' + s.id + '/change', {
    ...s,
    ...Object.fromEntries(Object.keys(fields).map((k) => [k, Number(s[k])])),
    action: change.value,
    reason: reason.value,
  })
}
function schedule() {
  const w = windowForm.value
  const iso = (v) => new Date(v + '+07:00').toISOString()
  run('maintenance', { ...w, starts: iso(w.starts), ends: iso(w.ends) })
}
function exportProfit() {
  const p = report.value
  download(
    'Profit-loss-' + props.db.period,
    ['Category', props.db.period],
    [
      ...p.income.map((r) => [r.name, r.amount]),
      ['Total revenue', p.revenue],
      ...p.costs.map((r) => [r.name, r.amount]),
      ['Total costs', p.expenses],
      ['Operating profit', p.net],
      ['Margin (%)', p.margin?.toFixed(2) ?? ''],
    ],
  )
}
</script>
<template>
  <div class="workflows">
    <p v-if="error" role="alert" class="red note">{{ error }}</p>
    <p v-if="success" role="status" class="green note">{{ success }}</p>
    <p v-if="db.closed" class="note">
      <LockKeyhole :size="14" /> {{ db.period }} is locked. Request reopening
      from Monthly report.
    </p>
    <details v-if="page === 'Cash' && !db.readOnly" class="panel">
      <summary><FileUp /> Import cash history <ChevronDown /></summary>
      <div class="content">
        <p>
          Up to 500 rows in CSV. Use ISO dates, signed whole IDR and unique
          references. Cash history never pays an invoice. Supported channels:
          Cash, BCA, BCA QRIS, Mandiri.
        </p>
        <div class="row wrap">
          <button
            class="text-link"
            @click="download('Cash-template', template, [])"
          >
            Download template
          </button>
          <input
            type="file"
            aria-label="Choose cash CSV"
            accept=".csv,text/csv"
            :disabled="busy"
            @change="file"
          />
          <button
            v-if="csv"
            class="text-link"
            :disabled="busy"
            @click="run('cash-import', { csv })"
          >
            Refresh preview
          </button>
        </div>
        <template v-if="preview">
          <div class="row wrap space">
            <b>{{ preview.rows.length }} rows · Net {{ rp(preview.net) }}</b>
            <v-btn
              color="primary"
              :disabled="busy || !preview.valid"
              @click="run('cash-import', { csv, commit: preview.token })"
              >Confirm import</v-btn
            >
          </div>
          <p v-if="!preview.valid" class="red">
            Correct all flagged rows and reselect your file. No rows have been
            posted.
          </p>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Line</th>
                  <th>Validation</th>
                  <th>Date</th>
                  <th>Reference</th>
                  <th>Category</th>
                  <th>Account</th>
                  <th>Amount</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in preview.rows" :key="r.row">
                  <td>{{ r.row }}</td>
                  <td :class="r.issue ? 'red' : 'green'">
                    {{ r.issue || 'Ready' }}
                  </td>
                  <td>{{ r.date }}</td>
                  <td>{{ r.reference }}</td>
                  <td>{{ r.category }}</td>
                  <td>{{ r.account }}</td>
                  <td>{{ Number.isFinite(r.amount) ? rp(r.amount) : '—' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </div>
    </details>
    <details v-if="page === 'Statements' && report" class="panel" open>
      <summary><FileDown /> Profit & loss <ChevronDown /></summary>
      <div class="content">
        <div class="row wrap space">
          <span>Cash basis · {{ db.period }} · Excludes internal transfers</span
          ><button class="text-link" @click="exportProfit">
            Export report
          </button>
        </div>
        <div class="stats row wrap">
          <div>
            <small>Revenue</small><b>{{ rp(report.revenue) }}</b>
          </div>
          <div>
            <small>Expenses</small><b>{{ rp(report.expenses) }}</b>
          </div>
          <div>
            <small>Operating profit</small
            ><b :class="report.net >= 0 ? 'green' : 'red'">{{
              rp(report.net)
            }}</b>
          </div>
          <div>
            <small>Margin</small
            ><b>{{
              report.margin === null ? '—' : report.margin.toFixed(2) + '%'
            }}</b>
          </div>
        </div>
        <details>
          <summary>Revenue and expense categories <ChevronDown /></summary>
          <div class="columns">
            <div v-for="(group, i) in [report.income, report.costs]" :key="i">
              <div v-for="r in group" :key="r.name" class="row space line">
                <span>{{ r.name }}</span><b>{{ rp(r.amount) }}</b>
              </div>
            </div>
          </div>
        </details>
        <p v-if="report.unmapped.length" class="note">
          Included under Other · {{ report.unmapped.join(', ') }}
        </p>
      </div>
    </details>
    <details v-if="['Cash', 'Statements'].includes(page)" class="panel">
      <summary>
        <Undo2 />
        {{
          page === 'Cash' ? 'Refunds & reversals' : 'Month close & reopening'
        }}
        · {{ history.filter((a) => !a.decision).length }} pending
        <ChevronDown />
      </summary>
      <div class="content">
        <form
          v-if="!db.readOnly"
          @submit.prevent="
            run('approvals', {
              action,
              target: page === 'Cash' ? target : db.period,
              reason,
            })
          "
        >
          <p v-if="page === 'Cash'">
            Record a full reversing entry on approval. The original receipt
            stays in history. No bank transfer or rebilling occurs. Paid
            commissions, payroll and bill payments require separate review.
          </p>
          <p v-else>
            Only previous months with reconciled entries can close. A different
            Finance officer must approve each change.
          </p>
          <v-autocomplete
            v-if="page === 'Cash'"
            label="Original transaction"
            v-model="target"
            :items="choices"
          />
          <v-text-field
            v-model="reason"
            label="Reason for request"
            maxlength="120"
            required
          />
          <v-btn
            type="submit"
            color="primary"
            :disabled="
              busy ||
              !reason.trim() ||
              (page === 'Cash'
                ? !target
                : !db.closed && db.period >= db.day.slice(0, 7))
            "
            >{{
              page === 'Cash'
                ? 'Request reversal'
                : 'Request ' + action.toLowerCase() + ' · ' + db.period
            }}</v-btn
          >
        </form>
        <p class="note">
          Pending requests across all periods and decisions for the selected
          month.
        </p>
        <section class="record" v-for="a of history" :key="a.id">
          <b
            >{{ a.id }} · {{ a.action }} · {{ a.target }} {{ a.reference }}
            {{ a.amount ? rp(a.amount) : '' }}</b
          >
          <p>{{ a.reason }}</p>
          <small
            >{{ a.requester }} · {{ fmt(a.created, true) }} ·
            {{ a.decision || 'Pending' }} {{ a.reviewer }}
            {{ a.decided ? fmt(a.decided, true) : '' }} {{ a.result }}</small
          >
          <div
            class="row wrap"
            v-if="!db.readOnly && !a.decision && db.me.id !== a.maker"
          >
            <button
              v-for="d of ['Approved', 'Rejected']"
              :key="d"
              class="text-link"
              :disabled="busy"
              @click="run('approvals/' + a.id, { decision: d })"
            >
              {{ d === 'Approved' ? 'Approve' : 'Reject' }}
            </button>
          </div>
        </section>
      </div>
    </details>
    <details v-if="page === 'Payroll'" class="panel">
      <summary><History /> Revisions & cancellations <ChevronDown /></summary>
      <div class="content">
        <template v-if="!db.readOnly && !db.closed">
          <p>
            Only unpaid slips can be changed. A revision needs a new approval.
            Cancellation is final for this slip.
          </p>
          <v-select
            label="Select payslip"
            :items="
              db.payroll
                .filter((p) => !p.cancelled && !p.entry)
                .map((p) => ({ title: p.id + ' · ' + p.name, value: p.id }))
            "
            :model-value="slip?.id"
            @update:model-value="
              (id) => (slip = { ...db.payroll.find((p) => p.id === id) })
            "
          />
          <form v-if="slip" @submit.prevent="saveSlip">
            <v-select
              v-model="change"
              :items="['Revise', 'Cancel']"
              label="Action"
            />
            <template v-if="change === 'Revise'"
              ><div class="columns">
                <v-text-field
                  v-model="slip.name"
                  label="Employee name"
                  required
                /><v-text-field
                  v-model="slip.position"
                  label="Position"
                  required
                />
                <v-text-field
                  v-for="(label, key) in fields"
                  :key="key"
                  v-model.number="slip[key]"
                  :label="label"
                  type="number"
                  min="0"
                  required
                />
              </div>
              <v-text-field v-model="slip.note" label="Note" /><b
                >Revised net · {{ rp(net) }}</b
              ></template
            >
            <v-text-field
              v-model="reason"
              label="Reason"
              required
              maxlength="120"
            /><v-btn
              type="submit"
              color="primary"
              :disabled="busy || !reason.trim()"
              >{{ change }} payslip</v-btn
            >
          </form></template
        >
        <details
          class="record"
          v-for="h of db.slipHistory"
          :key="h.slip + h.version"
        >
          <summary>
            {{ h.slip }} · v{{ h.version }} · {{ h.action }} ·
            {{ rp(h.snapshot.net) }} <ChevronDown />
          </summary>
          <p>
            {{ h.snapshot.name }} · {{ h.reason }} ·
            {{ fmt(h.created, true) }} · Edited by #{{ h.editor }}
          </p>
          <p>
            Prepared by #{{ h.snapshot.maker }} ·
            {{
              h.snapshot.checker
                ? 'Approved by #' + h.snapshot.checker
                : 'Unapproved'
            }}
          </p>
          <div v-for="(name, key) in fields" :key="key">
            {{ name }} · {{ rp(h.snapshot[key]) }}
          </div>
        </details>
        <p v-if="!db.slipHistory.length" class="note">No changes this month.</p>
      </div>
    </details>
    <details v-if="page === 'Monitor' && db.windows" class="panel">
      <summary><CalendarClock /> Scheduled maintenance <ChevronDown /></summary>
      <div class="content">
        <form v-if="!db.readOnly" @submit.prevent="schedule">
          <p>
            During a window measurements continue. Automatic incident tickets
            and related alerts are paused.
          </p>
          <v-autocomplete
            v-model="windowForm.customer"
            clearable
            label="Scope"
            :items="[
              { title: 'All services · ' + db.me.area, value: null },
              ...db.customers.map((c) => ({
                title: c.id + ' · ' + c.name,
                value: c.id,
              })),
            ]"
          />
          <div class="columns">
            <v-text-field
              type="datetime-local"
              label="Start (WIB)"
              v-model="windowForm.starts"
              required
            /><v-text-field
              type="datetime-local"
              label="End (WIB)"
              v-model="windowForm.ends"
              required
            />
          </div>
          <v-text-field
            label="Maintenance reason"
            v-model="windowForm.reason"
            maxlength="120"
            required
          />
          <v-btn type="submit" :disabled="busy" color="primary"
            >Schedule window</v-btn
          >
        </form>
        <section v-for="w of db.windows" :key="w.id" class="record">
          <b>{{ w.area }} · {{ w.customer || 'Area-wide' }} · {{ w.reason }}</b>
          <p>{{ fmt(w.starts, true) }} – {{ fmt(w.ends, true) }} WIB</p>
          <small v-if="w.cancelled">Cancelled</small
          ><small v-else-if="Date.parse(w.ends) <= Date.now()">Ended</small
          ><button
            v-else-if="!db.readOnly"
            class="text-link"
            :disabled="busy"
            @click="run('maintenance/' + w.id + '/cancel', {})"
          >
            Cancel window
          </button>
        </section>
      </div>
    </details>
  </div>
</template>
<style scoped>
.workflows {
  display: grid;
  gap: 12px;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
}
.workflows:not(:empty) {
  margin-bottom: 16px;
}
summary {
  display: flex;
  align-items: center;
  gap: 10px;
  font-weight: 700;
  cursor: pointer;
  list-style: none;
}
summary svg {
  width: 18px;
  color: var(--accent);
  flex-shrink: 0;
}
summary svg:last-child {
  margin-left: auto;
  color: var(--dim);
}
details[open] > summary svg:last-child {
  transform: rotate(180deg);
}
.panel {
  padding: 17px 20px;
}
.content,
form {
  display: grid;
  gap: 13px;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
}
.content {
  margin-top: 16px;
}
form :deep(.v-btn) {
  justify-self: start;
}
.columns {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 24px;
}
.record {
  padding: 12px;
  border-radius: 12px;
  background: var(--soft);
  overflow-wrap: anywhere;
}
.record p,
.line {
  margin: 6px 0;
}
.table-wrap {
  max-height: 320px;
}
input {
  max-width: 100%;
}
@media (max-width: 740px) {
  .columns {
    grid-template-columns: 1fr;
  }
  .panel {
    padding: 14px;
  }
}
</style>
