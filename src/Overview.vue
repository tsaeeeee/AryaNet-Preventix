<script setup>
import { computed, ref } from 'vue'
import {
  ArrowUpRight,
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
import { sum, rp, month, fmt, tone } from './format'
const props = defineProps({ db: Object })
const emit = defineEmits(['go', 'open'])
const selected = ref(null)
const stats = computed(() => {
  const { ledger, invoices, customers, period, day } = props.db
  const income = ledger.filter((l) => l.amount > 0),
    paid = invoices.filter((i) => i.payment),
    unpaid = invoices.filter((i) => !i.payment)
  const ins = sum(income),
    outs = -sum(ledger.filter((l) => l.amount < 0))
  const overdue = unpaid.filter((i) => i.due < day)
  const cards = [
    {
      title: 'Kas masuk',
      value: rp(ins),
      icon: ArrowDownLeft,
      text: income.length + ' transaksi',
      dest: 'Kas',
      accent: 'green',
    },
    {
      title: 'Kas keluar',
      value: rp(outs),
      icon: ArrowUpRight,
      text: ledger.length - income.length + ' transaksi',
      dest: 'Kas',
      accent: 'red',
    },
    {
      title: 'Sisa tagihan',
      value: rp(sum(unpaid, 'price')),
      icon: ReceiptText,
      text: overdue.length + ' lewat jatuh tempo',
      dest: 'Tagihan',
      accent: 'gold',
    },
    {
      title: 'Pelanggan aktif',
      value: customers.filter((c) => c.state === 'Aktif').length,
      icon: Users,
      text: 'Dari ' + customers.length + ' pelanggan saat ini',
      dest: 'Pelanggan',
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
  Intl.NumberFormat('id-ID', {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(n)
</script>
<template>
  <div class="metrics panel">
    <button v-for="c of stats.cards" :key="c.title" @click="emit('go', c.dest)">
      <span class="row muted"
        ><component :is="c.icon" :class="c.accent" :size="18" />
        {{ c.title }}</span
      >
      <strong>{{ c.value }}</strong><small>{{ c.text }}</small>
    </button>
  </div>
  <div class="overview-grid">
    <section class="panel chart">
      <div class="row space">
        <h2>Arus kas harian</h2>
        <button
          class="icon"
          aria-label="Buka arus kas"
          @click="emit('go', 'Kas')"
        >
          <ArrowUpRight :size="18" />
        </button>
      </div>
      <div class="row chart-head">
        <b>{{ rp(stats.ins - stats.outs) }}</b
        ><small>Arus kas bersih</small>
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
            fmt(p.date) + ' masuk ' + rp(p.in) + ' keluar ' + rp(p.out)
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
          <b>{{ fmt(stats.points[selected].date) }}</b
          ><br />Masuk {{ rp(stats.points[selected].in) }}<br />Keluar
          {{ rp(stats.points[selected].out) }}
        </div>
      </div>
      <div class="legend row">
        <span>Masuk</span><span>Keluar</span
        ><small>{{ month(db.period) }}</small>
      </div>
    </section>
    <section class="panel channels">
      <div class="row space">
        <h2>Penerimaan</h2>
        <Wallet :size="19" />
      </div>
      <div class="row chart-head">
        <b>{{ stats.ratio }}%</b
        ><small
          >{{ stats.paid.length }} dari {{ db.invoices.length }} tagihan
          lunas</small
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
          >{{ c.via }} <small>{{ c.count }} transaksi</small></span
        ><b>{{ rp(c.total) }}</b>
      </div>
      <p v-if="!stats.channels.length" class="empty">Belum ada penerimaan.</p>
    </section>
  </div>
  <section class="panel listing">
    <div class="bar row space">
      <h2>
        Tagihan belum lunas <small>{{ stats.unpaid.length }}</small>
      </h2>
      <button class="text-link row" @click="emit('go', 'Tagihan')">
        Semua tagihan <ArrowRight :size="15" />
      </button>
    </div>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Pelanggan</th>
            <th>No. tagihan</th>
            <th>Jatuh tempo</th>
            <th>Status</th>
            <th class="right">Nominal</th>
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
              <b>{{ i.name }}</b
              ><small>{{ i.plan }}</small>
            </td>
            <td>{{ i.id }}</td>
            <td>{{ fmt(i.due) }}</td>
            <td>
              <span :class="['tag', tone(i.status)]">{{ i.status }}</span>
            </td>
            <td class="right">
              <b>{{ rp(i.price) }}</b>
            </td>
            <td>
              <button class="icon" :aria-label="'Buka ' + i.id">
                <ChevronRight :size="16" />
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="!stats.unpaid.length" class="empty">
      Tidak ada tagihan terbuka pada periode ini.
    </p>
  </section>
</template>
