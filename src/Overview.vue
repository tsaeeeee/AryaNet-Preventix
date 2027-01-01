<script setup>
import { computed, ref } from 'vue'
import {
  ArrowUpRight,
  ClipboardList,
  RadioTower,
  Wrench,
  ArrowDownLeft,
  Wallet,
  Users,
  ChevronRight,
  ReceiptText,
  ArrowRight,
  Landmark,
  ScanLine,
  Banknote,
  FlaskConical,
} from '@lucide/vue'
import { sum, rp, month, fmt, tone, labelFor, transactions } from './format'
const props = defineProps({ db: Object })
const emit = defineEmits(['go', 'open'])
const selected = ref(null)
const operations = computed(() => {
  const d = props.db
  if (d.me.role !== 'Owner') return []
  const applications = d.applications.filter((a) =>
    new Date(Date.parse(a.submitted) + 25200000)
      .toISOString()
      .startsWith(d.period),
  )
  const live = d.tickets.filter((t) => !t.closed)
  const alerts = d.metrics.filter(
    (m) => !m.maintenance && (m.ppp === 'Offline' || m.optic === 'LOS'),
  )
  return [
    {
      title: 'Sales applications',
      value: applications.length,
      text:
        applications.filter((a) => a.decision === 'Approved').length +
        ' approved this month',
      icon: Users,
      dest: 'Applications',
    },
    {
      title: 'Open tickets',
      value: live.length,
      text: live.filter((t) => !t.technician).length + ' unassigned now',
      icon: ClipboardList,
      dest: 'Tickets',
    },
    {
      title: 'Field work',
      value: d.jobs.filter((j) => j.verified).length,
      text:
        'Verified this month · ' +
        d.jobs.filter((j) => !j.verified).length +
        ' pending',
      icon: Wrench,
      dest: 'Field',
    },
    {
      title: 'Network signals',
      value: d.demo ? 'Demo' : alerts.length,
      text: d.demo
        ? 'No live hardware feed'
        : d.metrics.length
          ? 'Last known offline / LOS · ' + d.metrics.length + ' samples'
          : 'No measurements',
      icon: RadioTower,
      dest: 'Monitor',
    },
  ]
})
const stats = computed(() => {
  const { ledger, invoices, customers, period, day } = props.db
  const income = ledger.filter((l) => l.amount > 0),
    paid = invoices.filter((i) => i.payment && i.status !== 'Refunded'),
    unpaid = invoices.filter((i) => !i.payment)
  const ins = sum(income),
    outs = -sum(ledger.filter((l) => l.amount < 0))
  const overdue = unpaid.filter((i) => i.due < day)
  const cards = [
    {
      title: 'Cash in',
      value: rp(ins),
      icon: ArrowDownLeft,
      text: transactions(income.length),
      dest: 'Cash',
      accent: 'green',
    },
    {
      title: 'Cash out',
      value: rp(outs),
      icon: ArrowUpRight,
      text: transactions(ledger.length - income.length),
      dest: 'Cash',
      accent: 'red',
    },
    {
      title: 'Outstanding balance',
      value: rp(sum(unpaid, 'price')),
      icon: ReceiptText,
      text: overdue.length + ' overdue',
      dest: 'Invoices',
      accent: 'gold',
    },
    {
      title: 'Active customers',
      value: customers.filter((c) => c.state === 'Aktif').length,
      icon: Users,
      text:
        customers.length +
        (customers.length === 1 ? ' customer in total' : ' customers in total'),
      dest: 'Customers',
      accent: 'blue',
    },
  ]
  const days = new Date(
    Date.UTC(+period.slice(0, 4), +period.slice(5), 0),
  ).getUTCDate()
  const points = Array.from({ length: days }, (_, n) => ({
    date: period + '-' + String(n + 1).padStart(2, '0'),
    in: 0,
    out: 0,
  }))
  for (const r of ledger)
    points[+r.date.slice(-2) - 1][r.amount > 0 ? 'in' : 'out'] += Math.abs(
      r.amount,
    )
  const max = Math.max(100000, ...points.flatMap((d) => [d.in, d.out]))
  const scale = 10 ** Math.floor(Math.log10(max))
  const top = (Math.ceil((max / scale) * 2) * scale) / 2
  const channels = Object.entries(Object.groupBy(income, (l) => l.via))
    .map(([via, rows]) => ({ via, total: sum(rows), count: rows.length }))
    .sort((a, b) => b.total - a.total)
  return {
    cards,
    channels,
    points,
    top,
    ins,
    outs,
    unpaid: unpaid.sort((a, b) => a.due.localeCompare(b.due)),
    paid,
    ratio: invoices.length
      ? Math.round((paid.length / invoices.length) * 100)
      : 0,
  }
})
const compact = (n) =>
  Intl.NumberFormat('en-GB', {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(n)
</script>
<template>
  <div class="metrics">
    <button v-for="c of stats.cards" :key="c.title" @click="emit('go', c.dest)">
      <span class="row muted"
        ><component :is="c.icon" :class="c.accent" :size="18" />
        {{ c.title }}</span
      >
      <strong>{{ c.value }}</strong><small>{{ c.text }}</small>
    </button>
  </div>
  <div v-if="operations.length" class="metrics">
    <button v-for="c of operations" :key="c.title" @click="emit('go', c.dest)">
      <span class="row muted"
        ><component :is="c.icon" class="blue" :size="18" />{{ c.title }}</span
      ><strong>{{
        c.title === 'Network signals' && !db.metrics.length && !db.demo
          ? '—'
          : c.value
      }}</strong
      ><small>{{ c.text }}</small>
    </button>
  </div>
  <div class="overview-grid">
    <section class="panel chart">
      <div class="row space">
        <h2>Daily cash flow</h2>
        <button
          class="icon"
          aria-label="View cash flow"
          @click="emit('go', 'Cash')"
        >
          <ArrowUpRight :size="18" />
        </button>
      </div>
      <div class="row chart-head">
        <b>{{ rp(stats.ins - stats.outs) }}</b><small>Net cash flow</small>
      </div>
      <div class="plot" @mouseleave="selected = null">
        <span
          v-for="n in [4, 3, 2, 1, 0]"
          :key="n"
          class="gridline"
          :style="{ bottom: n * 25 + '%' }"
          ><i>{{ compact((stats.top * n) / 4) }}</i></span
        >
        <div
          class="day"
          v-for="(p, i) of stats.points"
          :key="i"
          :aria-label="
            fmt(p.date) + ', cash in ' + rp(p.in) + ', cash out ' + rp(p.out)
          "
          @mouseenter="selected = i"
          @click="selected = i"
        >
          <div class="pair">
            <i :style="{ height: (p.in / stats.top) * 100 + '%' }"></i
            ><i :style="{ height: (p.out / stats.top) * 100 + '%' }"></i>
          </div>
          <small v-if="i === 0 || (i + 1) % 5 === 0">{{ i + 1 }}</small>
        </div>
        <div
          v-if="selected !== null && stats.points[selected]"
          class="tip"
          :style="{
            left:
              Math.min(
                78,
                Math.max(16, (selected / stats.points.length) * 100),
              ) + '%',
          }"
        >
          <b>{{ fmt(stats.points[selected].date) }}</b><br />Cash in
          {{ rp(stats.points[selected].in) }}<br />Cash out
          {{ rp(stats.points[selected].out) }}
        </div>
      </div>
      <div class="legend row">
        <span>Cash in</span><span>Cash out</span
        ><small>{{ month(db.period) }}</small>
      </div>
    </section>
    <section class="panel channels">
      <div class="row space">
        <h2>Payments received</h2>
        <Wallet :size="19" />
      </div>
      <div class="row chart-head">
        <b>{{ stats.ratio }}%</b
        ><small
          >{{ stats.paid.length }} of {{ db.invoices.length }}
          {{ db.invoices.length === 1 ? 'invoice' : 'invoices' }} paid</small
        >
      </div>
      <div class="track"><i :style="{ width: stats.ratio + '%' }"></i></div>
      <div v-for="c of stats.channels" class="method row" :key="c.via">
        <div class="method-icon">
          <component
            :is="
              c.via === 'Cash'
                ? Banknote
                : c.via.includes('QRIS')
                  ? ScanLine
                  : ['Simulasi', 'Sandbox'].includes(c.via)
                    ? FlaskConical
                    : Landmark
            "
            :size="16"
          />
        </div>
        <span
          >{{ labelFor(c.via) }}
          <small>{{ transactions(c.count) }}</small></span
        ><b>{{ rp(c.total) }}</b>
      </div>
      <p v-if="!stats.channels.length" class="empty">
        No payments received yet.
      </p>
    </section>
  </div>
  <section class="panel listing">
    <div class="bar row space">
      <h2>
        Unpaid invoices <small>{{ stats.unpaid.length }}</small>
      </h2>
      <button class="text-link row" @click="emit('go', 'Invoices')">
        All invoices <ArrowRight :size="15" />
      </button>
    </div>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Customer</th>
            <th>Invoice number</th>
            <th>Due date</th>
            <th>Status</th>
            <th class="right">Amount</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="i of stats.unpaid.slice(0, 6)"
            :key="i.id"
            @click="emit('open', 'invoice', i)"
          >
            <td>
              <b>{{ i.name }}</b><small>{{ i.plan }}</small>
            </td>
            <td>{{ i.id }}</td>
            <td>{{ fmt(i.due) }}</td>
            <td>
              <span :class="['tag', tone(i.status)]">{{
                labelFor(i.status)
              }}</span>
            </td>
            <td class="right">
              <b>{{ rp(i.price) }}</b>
            </td>
            <td>
              <button class="icon" :aria-label="'Open ' + i.id">
                <ChevronRight :size="16" />
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="!stats.unpaid.length" class="empty">
      No open invoices for this period.
    </p>
  </section>
</template>
