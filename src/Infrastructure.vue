<script setup>
import { computed, ref, watch } from 'vue'
import {
  Server,
  Monitor,
  Router,
  Network,
  Cable,
  Search,
  CornerDownRight,
  ChevronRight,
  Layers,
} from '@lucide/vue'
import { fmt, duration } from './format.js'
const props = defineProps({
  snapshot: Object,
  selected: String,
  port: String,
  customers: Array,
})
const emit = defineEmits(['device', 'port', 'service'])
const icons = { Server, VM: Monitor, Router, Switch: Network, OLT: Cable }
const site = ref(''),
  kind = ref(''),
  search = ref(''),
  serial = ref('')
const all = computed(() => props.snapshot.devices)
const options = (key) => [...new Set(all.value.map((d) => d[key]))].sort()
const sites = computed(() => options('site')),
  kinds = computed(() => options('kind'))
const rows = computed(() => {
  const query = search.value.trim().toLowerCase()
  return all.value
    .filter(
      (d) =>
        (!site.value || site.value === d.site) &&
        (!kind.value || kind.value === d.kind) &&
        [d.name, d.site, d.kind, d.parent, d.model, d.vendor]
          .join(' ')
          .toLowerCase()
          .includes(query),
    )
    .sort(
      (a, b) =>
        a.site.localeCompare(b.site) ||
        (a.parent || a.name).localeCompare(b.parent || b.name) ||
        Number(!!a.parent) - Number(!!b.parent) ||
        a.name.localeCompare(b.name),
    )
})
const groups = computed(() =>
  rows.value.reduce((groups, r) => {
    if (!groups.has(r.site)) groups.set(r.site, [])
    groups.get(r.site).push(r)
    return groups
  }, new Map()),
)
const current = computed(() =>
  rows.value.find((r) => r.name === props.selected),
)
const counts = computed(() =>
  rows.value.reduce(
    (c, d) => {
      if (d.status === 'Down') c.down++
      if (
        d.status === 'Stale' ||
        d.status === 'Unknown' ||
        d.status === 'No data'
      )
        c.missing++
      if (d.counts) {
        c.olts++
        for (const k of ['total', 'online', 'offline', 'los', 'unknown'])
          c[k] += d.counts[k]
      }
      return c
    },
    {
      olts: 0,
      down: 0,
      missing: 0,
      total: 0,
      online: 0,
      offline: 0,
      los: 0,
      unknown: 0,
    },
  ),
)
const clients = computed(() => new Map(props.customers.map((c) => [c.id, c])))
const units = computed(() =>
  props.snapshot.onus.filter((o) =>
    [o.serial, o.customer, clients.value.get(o.customer)?.name, o.status]
      .join(' ')
      .toLowerCase()
      .includes(serial.value.trim().toLowerCase()),
  ),
)
watch([site, kind, search], () => {
  if (!current.value) emit('device', rows.value[0]?.name || null)
})
watch(
  () => [props.selected, props.port],
  () => {
    serial.value = ''
  },
)
const tone = (s) =>
  ['Offline', 'Down', 'LOS'].includes(s)
    ? 'red'
    : ['Up', 'Online', 'Current'].includes(s)
      ? 'green'
      : s === 'Demo'
        ? 'blue'
        : 'gold'
const percent = (v) => (v == null ? '—' : Math.round(v) + '%')
const rate = (v) =>
  v == null
    ? '—'
    : (v / 1e6).toLocaleString('en-GB', { maximumFractionDigits: 2 })
</script>
<template>
  <section class="fleet panel" aria-label="Infrastructure">
    <div class="fleet-head">
      <h2><Layers :size="17" />Infrastructure</h2>
      <span v-if="snapshot.demo" class="demo"
        >Demo inventory · No live readings</span
      >
      <span v-else>Zabbix · Read only</span>
      <div class="filters">
        <label
          ><Search :size="15" /><input
            type="search"
            v-model="search"
            placeholder="Find a device"
            aria-label="Find a device"
        /></label>
        <select
          v-if="sites.length > 1"
          v-model="site"
          aria-label="Filter by site"
        >
          <option value="">All sites</option>
          <option v-for="s in sites" :key="s">{{ s }}</option>
        </select>
        <select
          v-if="kinds.length > 1"
          v-model="kind"
          aria-label="Filter by type"
        >
          <option value="">All types</option>
          <option v-for="s in kinds" :key="s">{{ s }}</option>
        </select>
      </div>
    </div>
    <div class="totals">
      <span
        ><b>{{ rows.length }}</b> Devices</span
      >
      <template v-if="!snapshot.demo">
        <span
          ><b :class="{ red: counts.down }">{{ counts.down }}</b> Down</span
        >
        <span
          ><b :class="{ gold: counts.missing }">{{ counts.missing }}</b>
          Unconfirmed</span
        >
      </template>
      <span
        ><b>{{ counts.olts }}</b> OLTs</span
      >
      <span
        ><b>{{ counts.total }}</b> ONUs</span
      >
      <template v-if="!snapshot.demo && counts.total">
        <span
          ><b class="green">{{ counts.online }}</b> Online</span
        >
        <span
          ><b :class="{ red: counts.offline + counts.los }">{{
            counts.offline + counts.los
          }}</b>
          Offline ({{ counts.los }} LOS)</span
        >
        <span
          ><b>{{ counts.unknown }}</b> Unknown</span
        >
      </template>
    </div>
    <div class="scroll">
      <div v-for="[group, devices] in groups" :key="group">
        <div class="line labels">
          <strong>{{ group }}</strong><span>State</span><span>CPU</span
          ><span>RAM</span><span>Disk</span><span>RX / TX · Mbps</span
          ><span>Access network</span>
        </div>
        <button
          v-for="d in devices"
          :key="d.name"
          class="line device"
          :aria-pressed="d.name === selected"
          @click="emit('device', d.name)"
        >
          <span class="name">
            <CornerDownRight v-if="d.parent" :size="14" />
            <component :is="icons[d.kind]" :size="17" />
            <span
              ><strong>{{ d.name }}</strong
              ><small>{{
                [d.kind, d.parent, d.vendor, d.model]
                  .filter(Boolean)
                  .join(' · ')
              }}</small></span
            >
          </span>
          <strong :class="tone(d.status)">{{ d.status }}</strong>
          <span v-for="k in ['cpu', 'ram', 'disk']" :key="k" class="metric"
            ><small>{{ k }}</small
            >{{ percent(d[k])
            }}<i v-if="d[k] != null"><i :style="{ width: d[k] + '%' }" /></i
          ></span>
          <span class="rate"
            ><small>RX / TX · Mbps</small>{{ rate(d.rx) }} /
            {{ rate(d.tx) }}</span
          >
          <span v-if="d.counts" class="access"
            >{{ d.ports }} PON · {{ d.counts.total }} ONU
            <small v-if="!snapshot.demo"
              >{{ d.counts.online }} online · {{ d.counts.los }} LOS</small
            ></span
          >
          <span v-else class="unused">—</span>
        </button>
      </div>
      <p v-if="!rows.length">No devices match these filters.</p>
    </div>
    <template v-if="current">
      <div class="caption">
        <strong>{{ current.name }}</strong>
        <template v-if="!snapshot.demo">
          <span>Uptime {{ duration(current.uptime) }}</span>
          <span
            >Last sample {{ fmt(current.sampled, true) }}
            {{ current.sampled ? 'WIB' : '' }}</span
          >
        </template>
        <span v-if="current.kind === 'OLT'"
          >PON ports and ONUs in your scope</span
        >
      </div>
      <div v-if="current.kind === 'OLT'" class="ports">
        <button
          v-for="p in snapshot.ports"
          :key="p.name"
          :aria-pressed="port === p.name"
          @click="emit('port', p.name === port ? null : p.name)"
        >
          <span
            ><strong>{{ p.name }}</strong
            ><ChevronRight :size="14"
          /></span>
          <span
            >{{ p.total }}{{ p.capacity ? ' / ' + p.capacity : '' }} ONU
            <b :class="tone(p.status)">{{
              snapshot.demo ? 'Demo' : p.status
            }}</b></span
          >
          <small v-if="!snapshot.demo"
            >{{ p.online }} online · {{ p.offline + p.los }} offline ({{
              p.los
            }}
            LOS) · {{ p.unknown }} unknown</small
          >
        </button>
        <p v-if="!snapshot.ports.length">No PON ports in scope.</p>
      </div>
      <template v-if="port">
        <div class="fleet-head">
          <strong
            >{{ current.name }} / {{ port }} · {{ units.length }} ONU</strong
          >
          <label
            ><Search :size="14" /><input
              v-model="serial"
              type="search"
              aria-label="Find an ONU"
              placeholder="Serial, service or status"
          /></label>
        </div>
        <div class="scroll units">
          <div v-for="o in units" :key="o.serial" class="unit">
            <strong>{{ o.serial }}</strong>
            <button
              v-if="clients.get(o.customer)?.state === 'Aktif'"
              class="blue"
              @click="emit('service', o.customer)"
            >
              {{ clients.get(o.customer).name }} · {{ o.customer }}
              <ChevronRight :size="13" />
            </button>
            <span v-else>{{ o.customer || 'Unassigned' }}</span>
            <strong :class="tone(o.status)">{{
              snapshot.demo ? 'Demo' : o.status
            }}</strong>
            <span>RX {{ o.optical == null ? '—' : o.optical + ' dBm' }}</span>
            <small>{{ fmt(o.at, true) }} {{ o.at ? 'WIB' : '' }}</small>
          </div>
          <p v-if="!units.length">No matching ONU in scope.</p>
        </div>
      </template>
    </template>
  </section>
</template>
<style scoped>
.fleet {
  padding: 16px;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  font-size: 12px;
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;
}
.fleet-head,
h2,
.filters,
label,
.name,
.totals,
.totals span,
.caption,
.unit button {
  display: flex;
  align-items: center;
  gap: 8px;
}
.fleet-head,
.filters,
.caption,
.totals {
  flex-wrap: wrap;
}
.fleet-head,
.caption,
p,
small,
.labels {
  color: var(--dim);
}
h2 {
  font-size: 15px;
  color: var(--ink);
  letter-spacing: -0.3px;
}
svg {
  color: var(--blue);
  flex: none;
}
.filters {
  margin-left: auto;
}
label,
select {
  background: var(--control);
  padding: 8px 11px;
  border-radius: 9px;
  min-width: 0;
  color: var(--ink);
}
select {
  appearance: auto;
  cursor: pointer;
  max-width: 100%;
}
input {
  min-width: 0;
  width: 160px;
  color: var(--ink);
  background: transparent;
  appearance: none;
  border: 0;
  outline: none;
}
label:focus-within {
  background: var(--focus);
}
.totals {
  gap: 9px 22px;
}
.totals span {
  gap: 6px;
  color: var(--dim);
}
.totals b {
  font-size: 16px;
  color: var(--ink);
}
.totals b.red {
  color: var(--neg);
}
.totals b.green {
  color: var(--pos);
}
.totals b.gold {
  color: var(--gold);
}
.scroll,
.ports {
  max-height: 420px;
  overflow: auto;
  scrollbar-width: thin;
}
.line,
.unit {
  display: grid;
  align-items: center;
  grid-template-columns:
    minmax(140px, 2fr) 1fr repeat(3, minmax(50px, 0.75fr))
    1.5fr 1.7fr;
  gap: 10px;
  width: 100%;
  text-align: left;
  padding: 9px 11px;
  border-radius: 9px;
}
.labels {
  font-size: 11px;
  background: var(--soft);
  position: sticky;
  top: 0;
  z-index: 1;
}
.labels strong,
.caption strong {
  color: var(--ink);
}
.name small,
.access small {
  display: block;
}
.metric small,
.rate small {
  display: none;
}
.metric i {
  display: block;
  height: 4px;
  background: var(--track);
  border-radius: 5px;
  margin-top: 4px;
  width: 78%;
}
.metric i i {
  background: var(--blue);
}
.device:hover,
.ports button:hover {
  background: var(--hover);
}
button[aria-pressed='true'] {
  background: var(--control);
}
button[aria-pressed='true'] .name strong,
.ports button[aria-pressed='true'] strong {
  color: var(--blue);
}
button:focus-visible {
  background: var(--focus);
}
.caption {
  gap: 5px 20px;
}
.ports {
  display: grid;
  gap: 8px;
  grid-template-columns: repeat(auto-fill, minmax(min(220px, 100%), 1fr));
  max-height: 205px;
}
.ports button {
  background: var(--soft);
  border-radius: 10px;
  display: grid;
  text-align: left;
  padding: 10px;
  gap: 4px;
}
.ports button[aria-pressed='true'] {
  background: var(--control);
}
.ports span {
  display: flex;
  justify-content: space-between;
  gap: 4px;
}
.unit {
  grid-template-columns: 1.1fr 2fr 0.8fr 1fr 1.25fr;
}
.unit:nth-child(odd) {
  background: var(--soft);
}
.unit button {
  text-align: left;
}
@media (max-width: 1050px) {
  .filters {
    margin: 0;
  }
  .line {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
  }
  .name,
  .rate,
  .unit button {
    grid-column: span 2;
  }
  .line > strong {
    text-align: right;
  }
  .metric small,
  .rate small {
    display: block;
  }
  .metric small {
    text-transform: uppercase;
  }
  .labels span,
  .unused {
    display: none;
  }
  .labels strong {
    grid-column: span 3;
    text-align: left;
  }
  .unit {
    grid-template-columns: 1fr 1fr;
  }
  .unit button {
    grid-row: 2;
  }
  .fleet {
    padding: 12px;
  }
  .scroll {
    max-height: 370px;
  }
  .filters,
  label {
    width: 100%;
  }
  input {
    flex: 1;
  }
  select {
    flex: 1;
  }
}
</style>
