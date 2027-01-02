<script setup>
import { ref, computed } from 'vue'
import JobEvidence from './JobEvidence.vue'
import { X, Printer, Copy, ExternalLink } from '@lucide/vue'
import { api, rp, month, fmt, duration, labelFor, choices } from './format'
const props = defineProps({ db: Object, kind: String, item: Object })
const emit = defineEmits(['close', 'open', 'saved'])
const k = props.kind,
  r = props.item || {},
  db = props.db
const edit = !!r.id,
  noc = db.me.role === 'NOCC',
  tech = db.me.role === 'Teknisi',
  sales = ['Sales', 'Partner'].includes(db.me.role),
  fin = db.me.role === 'Finance'
const busy = ref(false),
  error = ref(''),
  copied = ref(false)
const f = ref({
  date: db.day,
  period: db.period,
  additional: [],
  ...(k === 'payroll' ? { allowance: 0, extra: 0, deduction: 0 } : {}),
  state: sales ? 'Pemasangan' : 'Aktif',
  dueDay: 10,
  ...(k === 'review' ? { decision: 'Approved', appointment: db.day } : {}),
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
              r.status === 'Verifikasi' && noc && !db.readOnly
                ? 'Selesai'
                : r.status === 'Baru' && !db.readOnly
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
const payrollFields = {
  base: 'Base pay',
  allowance: 'Allowances',
  extra: 'Overtime / bonus',
  deduction: 'Deductions',
}
const additional = (db.openInvoices || []).filter(
  (i) => i.customer === r.customer && i.id !== r.id,
)
const total = computed(
  () =>
    r.price +
    additional
      .filter((i) => f.value.additional.includes(i.id))
      .reduce((n, i) => n + i.price, 0),
)
const indicators = [
  'Resolved within 24 h · 25%',
  'Repeat incidents · 30%',
  'On-time installs · 15%',
  'Jobs / present day · 10%',
  'Complete reports · 10%',
  'Attendance · 10%',
]
const titles = {
  field: 'New field report',
  job: 'Field report',
  attendance: 'Import attendance',
  network: 'Import network snapshot',
  employee: 'Performance details',
  asset: 'Asset snapshot',
  bill: 'New monthly bill',
  billPay: 'Pay recurring bill',
  transfer: 'Transfer funds',
  payroll: 'Prepare payslip',
  slip: 'Payslip details',
  salary: 'Record salary payment',
  review: 'Coverage review',
  application: 'Application details',
  customer: edit
    ? 'Customer details'
    : sales
      ? 'New application'
      : 'New customer',
  invoice: 'Customer invoice',
  payment: 'Verify payment',
  cash: 'Record transaction',
  cycle: 'Issue invoices',
  followup: 'Follow up',
  receipt: 'Transaction details',
  newTicket: 'New ticket',
  ticket: 'Service ticket',
  report: 'Standalone report',
  reportDetail: 'Technical report',
  observation: 'Network sample',
  user: 'Add user account',
  plan: 'Add plan',
  retire: 'Deactivate plan',
  complaint: 'Report an issue',
  toggle: 'Account access',
  message: 'Notification preview',
  payout: 'Pay commission',
  commission: 'Commission details',
  simulate: 'Simulate payment',
}
const path = {
  field: 'field',
  job: noc && !r.verified ? 'field/' + r.id + '/verify' : null,
  attendance: 'attendance',
  network: 'network',
  bill: 'bills',
  billPay: 'bills/' + r.id,
  transfer: 'transfers',
  payroll: 'payroll',
  slip:
    !r.cancelled && !r.checker && r.maker !== db.me.id
      ? 'payroll/' + r.id + '/approve'
      : null,
  salary: 'payroll/' + r.id + '/pay',
  review: 'review/' + r.id,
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
  payout: (String(r.id).startsWith('FEE-') ? 'fees/' : 'payout/') + r.id,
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
    job: 'Verify work',
    attendance: 'Import recap',
    network: 'Import snapshot',
    slip: 'Approve payslip',
    salary: 'Confirm payment',
    billPay: 'Confirm payment',
    review: 'Submit decision',
    payment: 'Confirm payment',
    retire: 'Deactivate',
    complaint: 'Submit report',
    cycle: 'Issue invoices',
    receipt: 'Mark as reconciled',
    simulate: 'Simulate payment',
    newTicket: 'Create ticket',
    payout: 'Record payment',
    toggle: r.enabled ? 'Deactivate' : 'Activate',
    observation: 'Save sample',
  }[k] || 'Save'
const options = (roles) =>
  db.users
    .filter((u) => u.enabled && roles.includes(u.role))
    .map((u) => ({ title: u.name, value: u.id }))
const customers = db.customers
  .filter((c) => k !== 'observation' || c.state === 'Aktif')
  .map((c) => ({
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
    error.value = 'Select the text and copy it manually.'
  }
}
async function submit(endpoint = path[k]) {
  if (busy.value || !endpoint || readonly) return
  if (
    ['cash', 'payment', 'payout', 'billPay', 'salary', 'transfer'].includes(
      k,
    ) &&
    !f.value.confirm
  )
    return
  busy.value = true
  error.value = ''
  try {
    const payload =
      k === 'complaint' ? { title: f.value.title } : { ...f.value }
    if (k === 'slip' || k === 'salary') payload.version = r.version
    if (k === 'ticket') delete payload.photos
    if (k === 'field') {
      for (const key of ['started', 'finished'])
        payload[key] = new Date(payload[key] + '+07:00').toISOString()
    }
    if (k === 'network') {
      try {
        payload.assets = JSON.parse(payload.snapshot)
      } catch {
        throw Error('Paste a valid JSON array.')
      }
      delete payload.snapshot
    }
    if (k === 'attendance') {
      payload.rows = payload.csv
        .trim()
        .split(/\r?\n/)
        .map((row) => {
          const cells = row.split(/[,;]/).map((x) => x.trim())
          if (cells.length !== 5 || cells.some((x) => !/^\d+$/.test(x)))
            throw Error('Each row needs five whole numbers.')
          return cells.map(Number)
        })
      delete payload.csv
    }
    if (k === 'review' && payload.decision === 'Rejected')
      delete payload.appointment
    if (k === 'user') {
      if (payload.role !== 'Customer') delete payload.customerRef
      if (payload.role !== 'NOCC') {
        delete payload.area
        delete payload.site
      }
      if (!payload.site?.trim()) delete payload.site
    }
    for (const key of [
      'base',
      'allowance',
      'extra',
      'deduction',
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
    if (k === 'observation') {
      if (res.ignored)
        throw Error(
          'A more recent reading exists. Refresh the service before recording another sample.',
        )
      res.chart = {
        target: payload.customer,
        field:
          ['rx', 'temp', 'sessionUptime', 'deviceUptime'].find(
            (key) => payload[key] != null,
          ) || (payload.optic === 'LOS' ? 'optic' : 'ppp'),
      }
    }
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
          aria-label="Close"
          :disabled="busy"
          @click="emit('close')"
        >
          <X :size="19" />
        </button>
      </header>
      <div class="body">
        <v-text-field
          v-if="
            ((k === 'customer' && fin) ||
              (k === 'review' && f.decision === 'Approved')) &&
            (error.includes('Possible match') || f.matchReason)
          "
          v-model="f.matchReason"
          label="Why is this a separate service?"
          hint="Verify the existing service before continuing. At least 5 characters."
          persistent-hint
          maxlength="120"
          required
        />
        <template v-if="['application', 'review'].includes(k)">
          <div>
            <small>{{ r.id }} · {{ r.source }} · {{ r.rep }}</small>
            <h2>{{ r.name }}</h2>
            {{ r.phone }}
          </div>
          <p>
            {{ r.address }} · {{ r.area }}<br />{{ r.plan }} ·
            {{ rp(r.price) }} / month
          </p>
          <template v-if="k === 'review' && !readonly">
            <v-select
              v-model="f.decision"
              label="Feasibility decision"
              :items="['Approved', 'Rejected']"
            />
            <v-text-field
              v-if="f.decision === 'Approved'"
              v-model="f.appointment"
              type="date"
              label="Installation date"
              :min="db.day"
              required
            />
            <v-text-field
              v-model="f.reason"
              label="Coverage findings or reason"
              required
              maxlength="120"
            />
            <p class="note">
              {{
                f.decision === 'Approved'
                  ? 'Confirm network coverage and capacity. Approval creates one installation ticket.'
                  : 'This will close the application without creating a customer or a ticket.'
              }}
            </p>
          </template>
          <p v-else class="note">
            {{ r.decision }} · {{ r.reason || 'Awaiting coverage review' }}
            <br v-if="r.ticket" />{{ r.ticket }} {{ r.appointment }}
          </p>
        </template>
        <template v-if="k === 'customer'">
          <div v-if="edit" class="note">
            {{ r.id }} · Registered on {{ fmt(r.created) }}
          </div>
          <fieldset class="fields" :disabled="readonly">
            <v-text-field v-model="f.name" label="Customer name" required />
            <v-text-field
              v-model="f.phone"
              label="WhatsApp"
              placeholder="08…"
              type="tel"
              required
            />
            <v-text-field v-model="f.area" label="Area" required />
            <v-text-field
              v-if="fin || db.me.role === 'Owner'"
              v-model="f.pppoe"
              label="PPPoE username (optional)"
            />
            <v-text-field
              class="wide"
              v-model="f.address"
              label="Installation address"
              :required="sales && !edit"
            />
            <template v-if="sales && !edit">
              <v-select
                class="wide"
                label="Active plan"
                v-model="f.planId"
                :items="
                  db.plans.map((p) => ({
                    title: p.name + ' · ' + rp(p.price),
                    value: p.id,
                  }))
                "
                no-data-text="No active plans"
              />
              <p v-if="!db.plans.length" class="wide note">
                Ask an administrator to add a plan first.
              </p>
            </template>
            <template v-else>
              <v-text-field
                v-model="f.plan"
                label="Plan name"
                placeholder="Home 25 Mbps"
                required
              />
              <v-text-field
                v-model="f.price"
                label="Monthly fee (Rp)"
                type="number"
                min="1"
                required
              />
            </template>
            <v-text-field
              v-model="f.dueDay"
              label="Due day of month"
              type="number"
              min="1"
              max="31"
              required
            />
            <v-select
              v-if="!sales || edit"
              v-model="f.state"
              label="Status"
              :readonly="!fin || r.state === 'Pemasangan'"
              :items="
                choices(
                  edit
                    ? ['Aktif', 'Suspend', 'Nonaktif', 'Pemasangan'].filter(
                        (s) =>
                          r.state === 'Pemasangan'
                            ? s === 'Pemasangan'
                            : s !== 'Pemasangan',
                      )
                    : ['Aktif', 'Pemasangan'],
                )
              "
            />
            <template v-if="fin || db.me.role === 'Owner'">
              <v-select
                v-model="f.sales"
                label="Sales rep (optional)"
                :readonly="!!readonly"
                :items="options(['Sales', 'Partner'])"
                clearable
              />
              <v-text-field
                v-model="f.commission"
                v-if="edit || f.state !== 'Pemasangan' || !f.sales"
                label="One-time commission (Rp)"
                min="0"
                type="number"
                required
              />
            </template>
          </fieldset>
          <p class="note">
            {{
              !edit && (sales || (f.sales && f.state === 'Pemasangan'))
                ? 'Admin will check coverage before an installation ticket is issued.'
                : f.state === 'Pemasangan'
                  ? 'Registration creates an installation ticket. The first invoice is issued when NOCC confirms completion.'
                  : edit
                    ? 'Fee changes apply to future invoices. Status changes only affect Preventix.'
                    : 'The full monthly fee will be billed immediately.'
            }}
          </p>
        </template>
        <template v-if="k === 'invoice'">
          <article class="invoice">
            <div class="row space">
              <b>AryaNet / Preventix</b><span>{{ labelFor(r.status) }}</span>
            </div>
            <h2>{{ r.id }}</h2>
            <p>{{ r.name }} · {{ r.customer }}</p>
            <dl>
              <dt>Billing period</dt>
              <dd>{{ month(r.period) }}</dd>
              <dt>Issued</dt>
              <dd>{{ fmt(r.issued) }}</dd>
              <dt>Due date</dt>
              <dd>{{ fmt(r.due) }}</dd>
              <dt>{{ r.plan }}</dt>
              <dd>{{ rp(r.price) }}</dd>
            </dl>
            <div class="row space">
              <b>Total</b><strong>{{ rp(r.price) }}</strong>
            </div>
            <p v-if="r.payment">
              Paid via {{ labelFor(r.via) }} · {{ fmt(r.paidOn) }}<br />{{
                r.payment
              }}
            </p>
            <p v-else-if="r.promised">
              Payment promised for {{ fmt(r.promised) }}
            </p>
            <small v-if="db.demo">DEMO • Test document</small>
          </article>
          <div class="row wrap no-print">
            <button class="secondary-action row" type="button" @click="print">
              <Printer :size="15" />Print
            </button>
            <a class="text-link" :href="'/api/documents/' + r.id + '/invoice'"
              >Invoice PDF</a
            >
            <a
              v-if="r.payment"
              class="text-link"
              :href="'/api/documents/' + r.id + '/receipt'"
              >Receipt PDF</a
            >
            <template v-if="fin && !db.readOnly && !r.payment">
              <button
                class="secondary-action"
                type="button"
                @click="emit('open', 'followup', r)"
              >
                Follow up
              </button>
              <button
                v-if="db.demo && !terminal"
                class="secondary-action"
                type="button"
                @click="emit('open', 'simulate', r)"
              >
                Simulate
              </button>
              <button
                v-if="db.sandbox && !terminal"
                class="secondary-action"
                type="button"
                :disabled="busy"
                @click="submit('checkout/' + r.id)"
              >
                Create sandbox link
              </button>
              <a
                v-if="r.url && r.checkout === 'open'"
                :href="r.url"
                target="_blank"
                rel="noreferrer"
                class="secondary-action row"
                >Open sandbox <ExternalLink :size="14"
              /></a>
              <button
                v-if="terminal"
                class="secondary-action"
                type="button"
                @click="submit('refresh/' + r.id)"
                :disabled="busy"
              >
                Check payment
              </button>
            </template>
          </div>
        </template>
        <template v-if="k === 'cycle'">
          <p>
            Issue invoices for {{ month(db.day.slice(0, 7)) }} to active
            customers who have not yet been billed? Existing invoices will stay
            unchanged.
          </p>
        </template>
        <template v-if="k === 'simulate'"
          ><p>
            Simulate a payment of <b>{{ rp(r.price) }}</b> for {{ r.id }}? No
            money will be transferred.
          </p></template
        >
        <template v-if="k === 'followup'">
          <p>{{ r.id }} · {{ r.name }}</p>
          <v-select
            label="Collection status"
            v-model="f.status"
            :items="choices(['Outstanding', 'Janji', 'Carryover'])"
          />
          <v-text-field
            v-if="f.status === 'Janji'"
            v-model="f.promised"
            label="Promised payment date"
            type="date"
            :min="db.day"
            required
          />
        </template>
        <template v-if="k === 'bill'">
          <p class="note">
            First month · {{ month(db.period) }}. This amount repeats every
            month.
          </p>
          <v-text-field
            label="Bill name or supplier"
            v-model="f.name"
            maxlength="90"
            required
          />
          <v-text-field
            label="Monthly amount (Rp)"
            v-model="f.amount"
            type="number"
            min="1"
            required
          />
          <v-text-field
            label="Due day of month"
            v-model="f.dueDay"
            type="number"
            min="1"
            max="31"
            required
          />
        </template>
        <template v-if="k === 'transfer'">
          <v-text-field label="From custodian" v-model="f.origin" required />
          <v-text-field label="To custodian" v-model="f.destination" required />
          <v-text-field
            label="Amount (Rp)"
            type="number"
            min="1"
            v-model="f.amount"
            required
          />
          <v-text-field
            label="Date"
            type="date"
            :max="db.day"
            v-model="f.date"
            required
          />
          <v-text-field
            label="Transfer reference"
            v-model="f.reference"
            required
          />
          <v-checkbox
            label="I have checked both custodians and the amount"
            v-model="f.confirm"
          />
        </template>
        <template v-if="k === 'payroll'">
          <b>{{ month(db.period) }}</b>
          <v-text-field label="Employee ID" v-model="f.employee" required />
          <v-text-field label="Employee name" v-model="f.name" required />
          <v-text-field label="Position" v-model="f.position" required />
          <div class="fields">
            <v-text-field
              v-for="(label, key) of payrollFields"
              :key="key"
              :label="label + ' (Rp)'"
              v-model="f[key]"
              type="number"
              min="0"
              required
            />
          </div>
          <v-text-field label="Note" v-model="f.note" maxlength="120" />
          <p class="note">
            Net pay ·
            {{ rp(+f.base + +f.allowance + +f.extra - f.deduction || 0) }}
          </p>
        </template>
        <article v-if="k === 'slip'" class="invoice">
          <small>{{ r.id }} · {{ month(r.period) }}</small>
          <h2>{{ r.name }}</h2>
          <p>{{ r.employee }} · {{ r.position }}</p>
          <dl>
            <template v-for="(name, field) of payrollFields" :key="field"
              ><dt>{{ name }}</dt>
              <dd>{{ rp(r[field]) }}</dd></template
            >
          </dl>
          <p>{{ r.note }}</p>
          <b>Net pay · {{ rp(r.net) }}</b>
          <p v-if="r.cancelled">Cancelled</p>
          <p v-else-if="!r.checker && r.maker === db.me.id">
            Awaiting another payroll officer’s approval.
          </p>
          <p v-if="r.entry">Payment · {{ r.entry }}</p>
          <div v-if="r.checker" class="row space">
            <a :href="'/api/payroll/' + r.id + '/pdf'" class="text-link"
              >Download payslip PDF</a
            ><button
              type="button"
              v-if="!r.entry && !readonly"
              class="text-link"
              @click="emit('open', 'salary', r)"
            >
              Record payment
            </button>
          </div>
        </article>
        <template
          v-if="['payment', 'cash', 'payout', 'billPay', 'salary'].includes(k)"
        >
          <b v-if="['salary', 'billPay'].includes(k)"
            >{{ r.name }} · {{ db.period }} · {{ rp(r.net || r.amount) }}</b
          >
          <v-select
            v-if="k === 'payment' && additional.length"
            v-model="f.additional"
            label="Other periods paid in this transfer"
            multiple
            :items="
              additional.map((i) => ({
                title: i.period + ' · ' + rp(i.price),
                value: i.id,
              }))
            "
            @update:model-value="
              (ids) =>
                (f.amount =
                  r.price +
                  additional
                    .filter((i) => ids.includes(i.id))
                    .reduce((n, i) => n + i.price, 0))
            "
          />
          <p v-if="k === 'payment'">
            {{ r.id }} · {{ r.name }} · <b>{{ rp(total) }}</b>
          </p>
          <p v-if="k === 'payout'">
            {{ db.users.find((u) => u.id === r.sales)?.name }} · {{ r.id }} ·
            <b>{{ rp(r.amount) }}</b>
          </p>
          <template v-if="k === 'cash'">
            <p class="note">
              Record subscription payments from the invoice so the outstanding
              balance updates.
            </p>
            <v-select
              label="Type"
              :items="choices(['Masuk', 'Keluar'])"
              v-model="f.direction"
            />
            <v-text-field
              label="Category or description"
              required
              v-model="f.category"
            />
          </template>
          <v-text-field
            v-if="['cash', 'payment'].includes(k)"
            label="Amount (Rp)"
            v-model="f.amount"
            type="number"
            min="1"
            required
          />
          <div class="fields">
            <v-select
              label="Payment method"
              v-model="f.via"
              :items="['BCA', 'BCA QRIS', 'Mandiri', 'Cash']"
            />
            <v-text-field
              label="Date"
              v-model="f.date"
              type="date"
              :max="db.day"
              :min="r.issued"
              required
            />
          </div>
          <v-text-field
            label="Account holder or cashier"
            v-model="f.account"
            required
          />
          <v-text-field
            label="Unique reference or receipt number"
            v-model="f.reference"
            required
          />
          <v-checkbox
            density="compact"
            label="I have checked the payment evidence"
            v-model="f.confirm"
            hide-details
          />
        </template>
        <template v-if="k === 'receipt'">
          <h2>{{ rp(r.amount) }} · {{ labelFor(r.via) }}</h2>
          <p>{{ r.id }} · {{ r.category }}</p>
          <dl>
            <dt>Date</dt>
            <dd>{{ fmt(r.date) }}</dd>
            <template v-if="r.customer"
              ><dt>Customer</dt>
              <dd>{{ r.name || r.customer }} · {{ r.area }}</dd></template
            >
            <dt>Account holder</dt>
            <dd>{{ r.account }}</dd>
            <dt>Reference</dt>
            <dd>{{ r.reference }}</dd>
            <dt>Invoice</dt>
            <dd>{{ r.invoice || '—' }}</dd>
            <dt>Recorded by</dt>
            <dd>{{ r.verifiedBy }}</dd>
            <dt>Reconciliation</dt>
            <dd>{{ fmt(r.reconciled, true) }}</dd>
          </dl>
          <p v-if="r.reversedBy" class="note">Reversed by {{ r.reversedBy }}</p>
          <p v-if="r.checkedBy" class="note">
            Reviewed by {{ r.checkedBy }} (#{{ r.checker }})
          </p>
          <p v-else-if="!r.reconciled && !r.maker" class="note">
            The original recorder is unverified. Check the source records.
          </p>
          <p v-else-if="!r.reconciled && r.maker === db.me.id" class="note">
            Another Finance user must review this transaction.
          </p>
          <p v-else-if="!r.reconciled" class="note">
            Reconcile only after checking the bank statement or cash deposit.
          </p>
        </template>
        <template v-if="['newTicket', 'observation', 'report'].includes(k)">
          <v-autocomplete
            label="Customer"
            :items="customers"
            v-model="f.customer"
            :readonly="!!r.customer"
            no-data-text="No matching customers"
          />
        </template>
        <template v-if="k === 'newTicket'">
          <v-select
            label="Ticket type"
            :items="[
              { title: 'Service issue', value: 'GGN' },
              { title: 'Maintenance', value: 'MTC' },
            ]"
            v-model="f.kind"
          />
          <v-select
            label="Priority"
            v-model="f.priority"
            :items="choices(['Normal', 'Tinggi', 'Kritis'])"
          />
          <v-text-field
            v-model="f.title"
            label="Issue summary"
            maxlength="120"
            required
          />
        </template>
        <template v-if="k === 'attendance'">
          <p class="note">
            {{ month(db.period) }} · Enter one line per technician. Existing
            rows for these IDs will be replaced together.
          </p>
          <p>
            Employee ID, scheduled days, days present, approved leave, certified
            sick days
          </p>
          <v-textarea
            rows="6"
            v-model="f.csv"
            placeholder="3,24,22,1,1"
            required
            label="CSV rows without headers"
          />
        </template>
        <template v-if="k === 'employee'">
          <b>{{ r.name }} · {{ month(db.period) }}</b>
          <template v-if="r.values">
            <p class="note">
              {{
                r.score == null
                  ? 'Insufficient data'
                  : 'Score · ' + r.score + ' / 100'
              }}
              · {{ r.coverage }}% data coverage
            </p>
            <div class="row space" v-for="(n, i) of r.values" :key="i">
              <span>{{ indicators[i] }}</span><b>{{
                n == null
                  ? 'No data'
                  : i === 3
                    ? n.toFixed(2)
                    : (n * 100).toFixed(1) + '%'
              }}</b>
            </div>
            <small>{{
              r.hours
                ? r.hours.attended +
                  ' days present · ' +
                  r.hours.scheduled +
                  ' scheduled'
                : 'Attendance has not been imported.'
            }}</small>
            <small v-if="r.provisional"
              >The 30-day repeat check is still open for some tickets.</small
            >
          </template>
          <p v-else-if="r.role === 'Finance'">
            {{ r.total }} entries recorded · {{ r.checked }} reconciled
          </p>
          <p v-else>
            {{ r.total }} submissions · {{ r.approved }} approved ·
            {{ r.rejected }} rejected · {{ r.activated }} first payments in this
            period
          </p>
        </template>
        <template v-if="k === 'asset'">
          <h2>{{ r.name }} · {{ r.kind }}</h2>
          <p>
            {{ r.area }} · {{ r.lat }}, {{ r.lon }}<br />{{ r.specification }}
          </p>
          <p>
            {{ r.available }} free of {{ r.ports }} ports · {{ r.used }} used ·
            {{ r.reserved }} reserved · {{ r.damaged }} damaged
          </p>
          <p v-if="r.parent">Upstream · {{ r.parent }}</p>
          <p v-if="r.onu">ONU · {{ r.onu }}</p>
          <p v-if="r.alarm" class="red">{{ r.alarm }}</p>
          <p class="note">{{ r.status }} · {{ fmt(r.sampled, true) }}</p>
        </template>
        <template v-if="k === 'network'">
          <p>
            Import up to 100 sites in {{ db.me.area }}. This updates local
            monitoring data only. The last known sample is retained until
            replaced.
          </p>
          <v-textarea
            v-model="f.snapshot"
            rows="7"
            required
            label="Network snapshot (JSON array)"
          />
          <button
            type="button"
            class="text-link"
            @click="
              f.snapshot = JSON.stringify(
                [
                  {
                    kind: 'ODP',
                    name: 'ODP-01',
                    specification: '1:8 splitter',
                    lat: -7.97,
                    lon: 112.66,
                    ports: 8,
                    used: 3,
                    reserved: 1,
                    damaged: 0,
                    status: 'Sample',
                    sampled: new Date().toISOString(),
                  },
                ],
                null,
                2,
              )
            "
          >
            Load example format
          </button>
        </template>
        <template v-if="k === 'field'">
          <v-text-field
            label="Task"
            v-model="f.category"
            placeholder="New ODP installation"
            required
          />
          <v-select label="Review area" :items="db.areas" v-model="f.area" />
          <v-text-field
            label="Location or asset"
            v-model="f.location"
            required
          />
          <v-text-field
            label="Started (WIB)"
            type="datetime-local"
            v-model="f.started"
            required
          />
          <v-text-field
            label="Finished (WIB)"
            type="datetime-local"
            v-model="f.finished"
            required
          />
          <v-textarea
            label="Work performed"
            rows="3"
            v-model="f.details"
            required
          />
          <small
            >Open your submitted report to attach photos before
            verification.</small
          >
        </template>
        <template v-if="k === 'job'">
          <b>{{ r.category }} · {{ r.location }}</b>
          <p>{{ r.name }} · {{ r.area }}</p>
          <p>{{ r.details }}</p>
          <JobEvidence :job="r" :writable="tech && !r.verified && !readonly" />
        </template>
        <template v-if="k === 'ticket'">
          <JobEvidence :job="r" :writable="tech && !readonly" />
          <div class="fields" v-if="tech || r.finished">
            <v-text-field
              label="ODP port"
              :readonly="noc || !!readonly"
              v-model="f.port"
            />
            <v-text-field
              label="Optical power"
              :readonly="noc || !!readonly"
              v-model="f.optical"
            />
            <v-text-field
              label="Materials used"
              :readonly="noc || !!readonly"
              v-model="f.material"
              class="wide"
            />
          </div>
          <div class="row space">
            <b>{{ r.id }} · {{ r.title }}</b
            ><button
              v-if="noc || db.me.role === 'Owner'"
              class="text-link"
              type="button"
              @click="emit('open', 'chat', r)"
            >
              Chat
            </button>
          </div>
          <p>
            {{
              [c.name, c.phone, c.area, c.address || c.pppoe, c.plan]
                .filter(Boolean)
                .join(' · ')
            }}
          </p>
          <p class="note">
            {{ labelFor(r.source) }} · {{ fmt(r.created, true)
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
              label="Technician"
              v-model="f.technician"
              :readonly="!noc || !!readonly || f.status === 'Selesai'"
              :items="options(['Teknisi'])"
            />
            <v-select
              label="Status"
              v-model="f.status"
              :readonly="!!readonly"
              :items="
                choices(
                  readonly
                    ? [f.status]
                    : [
                        'Diproses',
                        'Menunggu',
                        ...(tech
                          ? ['Verifikasi']
                          : r.status === 'Verifikasi'
                            ? ['Selesai']
                            : []),
                      ],
                )
              "
            />
          </div>
          <v-text-field
            v-if="r.kind === 'GGN'"
            label="Root cause"
            v-model="f.cause"
            :readonly="noc || !!readonly"
            :required="f.status === 'Verifikasi'"
          />
          <v-textarea
            label="Work performed and outcome"
            v-model="f.resolution"
            rows="3"
            :readonly="noc || !!readonly"
            :required="f.status === 'Verifikasi'"
          />
          <p v-if="!r.closed && !db.readOnly" class="note">
            {{
              tech
                ? 'Select Awaiting review when work is complete. NOCC will review your report.'
                : 'Assign a technician. You can select Completed after the technician submits a report.'
            }}
          </p>
          <p v-if="r.kind === 'PSB' && !r.closed" class="note">
            Completing the installation activates the service and issues the
            first invoice.
          </p>
        </template>
        <template v-if="k === 'observation'">
          <p class="note">
            {{
              r.sampled
                ? 'Last sample · ' +
                  fmt(r.sampled, true) +
                  ' · Inform ' +
                  fmt(r.lastInform, true)
                : 'Enter the latest device readings.'
            }}<br />If PPPoE stays offline and the optical signal is lost for
            five minutes across multiple samples, a ticket may open
            automatically.
          </p>
          <div class="fields">
            <v-select
              label="PPPoE session"
              v-model="f.ppp"
              :items="['Online', 'Offline', 'Unknown']"
            />
            <v-select
              label="Optical signal"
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
              label="Temperature (°C)"
              v-model="f.temp"
              type="number"
              step="any"
            />
            <v-text-field
              label="Device uptime (seconds)"
              v-model="f.deviceUptime"
              type="number"
              min="0"
            />
            <v-text-field
              label="Session uptime (seconds)"
              v-model="f.sessionUptime"
              type="number"
              min="0"
            />
            <v-text-field
              label="Minutes since last ACS inform"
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
          <v-text-field label="Work type" v-model="f.category" required />
          <v-textarea
            label="Work details"
            v-model="f.details"
            rows="4"
            required
          />
        </template>
        <template v-if="k === 'reportDetail'"
          ><b
            >{{ r.ticket || r.id }} ·
            {{ r.ticket ? labelFor(r.category) : r.category }}</b
          >
          <p>{{ c.name }} · {{ r.author }} · {{ fmt(r.date, true) }}</p>
          <p class="pre">{{ r.details }}</p></template
        >
        <template v-if="k === 'commission'"
          ><b>{{ r.name }} · {{ rp(r.commission) }}</b>
          <p>First payment · {{ r.receipt || '—' }}</p>
          <p>Commission receipt · {{ r.payout || '—' }}</p></template
        >
        <template v-if="k === 'message'">
          <small
            >{{ labelFor(r.target) }} · {{ fmt(r.created, true) }} · Not
            sent</small
          >
          <p class="pre message">{{ r.message }}</p>
          <button type="button" class="secondary-action row" @click="copy">
            <Copy :size="16" />{{ copied ? 'Copied' : 'Copy text' }}
          </button>
        </template>
        <template v-if="k === 'complaint'">
          <p class="note">
            Reporting an issue for service {{ db.me.customerRef }}. Do not
            include passwords or PINs.
          </p>
          <v-text-field
            label="Issue summary"
            maxlength="120"
            v-model="f.title"
            required
          />
        </template>
        <template v-if="k === 'plan'">
          <v-text-field
            v-model="f.name"
            maxlength="90"
            label="Plan name"
            required
          />
          <v-text-field
            type="number"
            min="1"
            v-model="f.price"
            label="Monthly fee (Rp)"
            required
          />
        </template>
        <p v-if="k === 'retire'">
          {{ r.name }} will no longer be available for new registrations.
          Existing customers will keep their plans.
        </p>
        <template v-if="k === 'user'">
          <v-text-field v-model="f.name" label="Name" required />
          <v-text-field v-model="f.email" label="Email" type="email" required />
          <v-select
            v-model="f.role"
            label="Role"
            :items="
              choices([
                'Admin',
                'Finance',
                'NOCC',
                'Teknisi',
                'Sales',
                'Partner',
                'Customer',
              ])
            "
          />
          <v-checkbox
            v-if="db.demo && f.role === 'Finance'"
            label="Grant payroll and attendance access in this demo"
            v-model="f.demoPayroll"
          />
          <template v-if="f.role === 'NOCC'">
            <v-text-field label="Customer area" v-model="f.area" required />
            <v-text-field label="Router site (optional)" v-model="f.site" />
            <p class="note">
              Use the exact names from the customer records and Zabbix. Leave
              the site blank to disable router access.
            </p>
          </template>
          <template v-if="f.role === 'Customer'">
            <v-autocomplete
              label="Customer service ID"
              v-model="f.customerRef"
              :items="customers"
            />
            <p class="note">
              Verify the account holder’s identity. This account will see the
              full billing history for the selected service.
            </p>
          </template>
          <v-text-field
            v-model="f.password"
            label="Password (at least 12 characters)"
            type="password"
            autocomplete="new-password"
            minlength="12"
            required
          />
        </template>
        <template v-if="k === 'toggle'"
          ><p>
            {{ r.enabled ? 'Deactivate' : 'Activate' }} the account for
            {{ r.name }}? All sessions for this account will end.
            <button
              v-if="r.enabled && !db.readOnly"
              type="button"
              class="secondary-action"
              :disabled="busy"
              @click="submit('users/' + r.id + '/revoke')"
            >
              Revoke sessions only
            </button>
          </p></template
        >
        <p v-if="error" class="red" role="alert">{{ error }}</p>
      </div>
      <footer class="row">
        <v-btn variant="text" :disabled="busy" @click="emit('close')">{{
          readonly || !path[k] ? 'Close' : 'Cancel'
        }}</v-btn>
        <v-btn
          v-if="
            k === 'invoice' && fin && !db.readOnly && !r.payment && !terminal
          "
          color="primary"
          @click="emit('open', 'payment', r)"
          >Record payment</v-btn
        >
        <v-btn
          v-if="path[k] && !readonly"
          color="primary"
          :loading="busy"
          :disabled="
            [
              'cash',
              'payment',
              'payout',
              'billPay',
              'salary',
              'transfer',
            ].includes(k) && !f.confirm
          "
          type="submit"
          >{{ label }}</v-btn
        >
      </footer>
    </form>
  </v-dialog>
</template>
