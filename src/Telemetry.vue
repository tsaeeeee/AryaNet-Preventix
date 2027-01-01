<script setup>
import { computed, ref, watch, onMounted, onUnmounted, nextTick } from 'vue'
import {
  Server,
  Cpu,
  Activity,
  MemoryStick,
  ArrowRightLeft,
  HardDrive,
  Network,
  Timer,
  Router,
  RadioTower,
  Thermometer,
  Clock,
  Signal,
  PlugZap,
} from '@lucide/vue'
import { api, duration } from './format.js'
import MetricCard from './MetricCard.vue'
import Infrastructure from './Infrastructure.vue'

const props = defineProps({ db: Object, choice: Object, refreshKey: Number })
const emit = defineEmits(['expired'])
const minutes = ref(15),
  windows = [
    [15, '15m'],
    [60, '1h'],
    [360, '6h'],
    [1440, '24h'],
  ]
const router = ref(null),
  customer = ref(null),
  source = ref(props.db.demo ? 'field' : 'collector')
const devices = computed(() =>
  props.db.routers.map((r) => ({
    title: r.name + ' · ' + r.site,
    value: r.name,
  })),
)
const services = computed(() =>
  props.db.customers
    .filter((c) => c.state === 'Aktif')
    .map((c) => ({ title: c.name + ' · ' + c.id, value: c.id })),
)
const lab = ref(null),
  net = ref(null),
  service = ref(null),
  error = ref('')
const fleet = ref(null),
  port = ref(null)
const serviceBlock = ref(null)
watch(
  services,
  (items) => {
    if (!items.some((r) => r.value === customer.value))
      customer.value = items[0]?.value ?? null
  },
  { immediate: true },
)
watch(
  devices,
  (items) => {
    if (!items.some((r) => r.value === router.value))
      chooseDevice(items[0]?.value ?? null)
  },
  { immediate: true },
)
function chooseDevice(name) {
  if (name === router.value) return
  port.value = null
  router.value = name
}
async function openService(id) {
  customer.value = id
  source.value = props.db.demo ? 'field' : 'collector'
  await nextTick()
  serviceBlock.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}
watch(
  () => props.choice,
  async (c) => {
    if (!c) return
    customer.value = c.target
    if (c.field) source.value = 'field'
    await nextTick()
    serviceBlock.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  },
  { immediate: true },
)

let timer,
  token = 0
function request(kind, id) {
  return id
    ? api(
        'telemetry?' +
          new URLSearchParams({
            source: kind,
            target: id,
            minutes: minutes.value,
          }),
      )
    : null
}
async function refresh() {
  if (document.hidden) return
  const t = ++token
  const results = await Promise.allSettled([
    props.db.demo ? api('vm-metrics?minutes=' + minutes.value) : null,
    !props.db.demo ? request('zabbix', router.value) : null,
    request(source.value, customer.value),
    api(
      'infrastructure?' +
        new URLSearchParams({
          ...(router.value ? { device: router.value } : {}),
          ...(port.value ? { port: port.value } : {}),
        }),
    ),
  ])
  if (t !== token) return
  error.value = ''
  for (const [i, result] of results.entries()) {
    const target = [lab, net, service, fleet][i]
    target.value = result.status === 'fulfilled' ? result.value : null
    if (result.status === 'rejected') {
      if (
        i === 3 &&
        result.reason.code === 403 &&
        (port.value || router.value)
      ) {
        if (port.value) port.value = null
        else chooseDevice(null)
      }
      if (result.reason.code === 401) emit('expired')
      error.value = 'Some readings are unavailable. Retrying automatically.'
    }
  }
}
watch(
  [router, customer, source, minutes, port],
  ([r, c, s, m, p], [pr, pc, ps, pm, pp]) => {
    if ((r !== pr || p !== pp) && fleet.value)
      fleet.value = { ...fleet.value, ports: [], onus: [] }
    token++
    if (r !== pr || m !== pm) net.value = null
    if (c !== pc || s !== ps || m !== pm) service.value = null
    if (m !== pm) lab.value = null
    refresh()
  },
)
watch(() => props.refreshKey, refresh)
onMounted(() => {
  refresh()
  timer = setInterval(refresh, 15000)
  document.addEventListener('visibilitychange', refresh)
})
onUnmounted(() => {
  token++
  clearInterval(timer)
  document.removeEventListener('visibilitychange', refresh)
})
const last = computed(() => lab.value?.rows.at(-1))
const live = computed(() => last.value && lab.value.now - last.value.at < 45000)
const pulse = computed(
  () => last.value?.pulse && lab.value.now - last.value.pulse < 60000,
)
const now = computed(
  () => lab.value?.now || net.value?.now || service.value?.now,
)
const time = (t) =>
  t
    ? new Date(t).toLocaleTimeString('en-GB', { timeZone: 'Asia/Jakarta' })
    : '—'
const blue = 'var(--blue)',
  green = 'var(--pos)',
  orange = 'var(--accent)',
  purple = 'var(--violet)'
const traffic = [
  ['rx', 'RX', blue, 1e6],
  ['tx', 'TX', orange, 1e6],
]
const gib = 1024 ** 3
const hostCards = computed(() => [
  ['CPU usage', Cpu, '%', [['cpu', '', blue]], 100],
  [
    'Load average',
    Activity,
    '',
    [
      ['load1', '1m', purple],
      ['load5', '5m', blue],
      ['load15', '15m', orange],
    ],
  ],
  [
    'Memory',
    MemoryStick,
    'GiB',
    [['ram', '', green, gib]],
    last.value?.ramTotal / gib,
  ],
  [
    'Swap',
    ArrowRightLeft,
    'MiB',
    [['swap', '', purple, 1024 ** 2]],
    last.value?.swapTotal / 1024 ** 2,
  ],
  [
    'Disk usage',
    HardDrive,
    'GiB',
    [['disk', '', orange, gib]],
    last.value?.diskTotal / gib,
  ],
  ['Network traffic', Network, 'Mbps', traffic],
])
const routerCards = computed(() => {
  const keys =
    props.db.routers.find((r) => r.name === router.value)?.metrics || []
  const core = hostCards.value
    .slice(0, 5)
    .map(([name, icon, unit, series]) => {
      const items = series
        .filter(([k]) => keys.includes(k))
        .map(([k, name, color]) => [k, name, color])
      return [name, icon, unit ? '%' : '', items, unit ? 100 : undefined]
    })
    .filter((c) => c[3].length)
  return [
    ...core,
    ['Traffic', ArrowRightLeft, 'Mbps', traffic],
    ['Device uptime', Timer, 'h', [['uptime', '', green, 3600]]],
  ]
})
const serviceCards = [
  ['Optical RX', Signal, 'dBm', [['rx', '', blue]]],
  ['Temperature', Thermometer, '°C', [['temp', '', orange]]],
  ['PPP session', Clock, 'h', [['sessionUptime', '', purple, 3600]]],
  ['Device uptime', Timer, 'h', [['deviceUptime', '', green, 3600]]],
  [
    'PPP status',
    Network,
    '',
    [['ppp', '', blue]],
    ['Offline', 'Unknown', 'Online'],
  ],
  [
    'Optical status',
    PlugZap,
    '',
    [['optic', '', green]],
    ['LOS', 'Unknown', 'Normal'],
  ],
]
const routerState = computed(() =>
  !router.value
    ? 'No assigned device'
    : props.db.demo
      ? 'Demo inventory'
      : !net.value?.rows.length
        ? 'No readings'
        : net.value.now - net.value.rows.at(-1).at > 300000
          ? 'Stale'
          : 'Receiving samples',
)
</script>
<template>
  <section class="telemetry">
    <div class="panel scope">
      <div class="ident">
        <div class="server-icon"><Server :size="21" /></div>
        <div>
          <h2>
            {{ lab?.enabled ? 'Metrotech Dev 2117' : 'Network overview' }}
          </h2>
          <div class="facts" v-if="lab?.enabled">
            <strong :class="live ? 'green' : 'gold'">{{
              live ? 'VM reporting' : 'Waiting for VM'
            }}</strong>
            <span v-if="last?.cores">{{ last.cores }} vCPU</span>
            <span>Up {{ duration(last?.uptime) }}</span>
            <strong :class="pulse ? 'green' : 'gold'">{{
              pulse ? 'Zabbix engine active' : 'Zabbix heartbeat missing'
            }}</strong>
          </div>
          <div class="facts" v-else>
            {{ devices.length }} network devices · {{ services.length }} active
            services
          </div>
        </div>
      </div>
      <div class="timegroup">
        <small>{{ time(now) }} WIB · Auto 15s</small>
        <div class="switcher">
          <button
            v-for="[m, title] of windows"
            :key="m"
            :aria-pressed="minutes === m"
            @click="minutes = m"
          >
            {{ title }}
          </button>
        </div>
      </div>
    </div>
    <p v-if="error" class="red" role="alert">{{ error }}</p>
    <template v-if="lab?.enabled">
      <div class="charts">
        <MetricCard
          v-for="[title, icon, unit, series, ceiling] of hostCards"
          :key="title"
          v-bind="{ title, icon, unit, series, ceiling }"
          :rows="lab.rows"
          :now="lab.now"
          :start="lab.start"
          :gap="lab.bucket * 2.5"
          empty="Waiting for the next VM sample"
        />
      </div>
      <small class="caption"
        >Linux VM counters · Application disk · Primary interface · Zabbix check
        {{ time(last?.pulse) }} WIB</small
      >
    </template>
    <Infrastructure
      v-if="fleet?.devices.length"
      :snapshot="fleet"
      :selected="router"
      :port="port"
      :customers="db.customers"
      @device="chooseDevice"
      @port="port = $event"
      @service="openService"
    />
    <div class="section-head" v-if="!db.demo && router">
      <h2>
        <Router :size="18" /> {{ router }}
        <small>Zabbix · {{ routerState }}</small>
      </h2>
    </div>
    <div
      class="charts"
      :class="{ pair: routerCards.length === 2 }"
      v-if="!db.demo && router"
    >
      <MetricCard
        v-for="[title, icon, unit, series, ceiling] of routerCards"
        :key="title"
        v-bind="{ title, icon, unit, series }"
        :ceiling="ceiling"
        :rows="net?.rows || []"
        :start="net?.start"
        :now="net?.now"
        :gap="300000"
        empty="Waiting for Zabbix samples"
      />
    </div>
    <div v-else-if="!fleet?.devices.length" class="panel placeholder">
      <span><ArrowRightLeft :size="16" />RX <b>—</b> TX <b>—</b></span>
      <span><Timer :size="16" />Device uptime <b>—</b></span>
      <small>{{
        db.demo
          ? 'Live device charts require a connected Zabbix source.'
          : 'No device available in your scope.'
      }}</small>
    </div>
    <div ref="serviceBlock" class="section-head">
      <h2>
        <RadioTower :size="18" /> Service history
        <small v-if="source === 'field' && db.demo">Demo field log</small>
      </h2>
      <div class="switcher">
        <button
          v-for="[key, label] of [
            ['collector', 'Collector'],
            ['field', 'Field log'],
          ]"
          :key="key"
          :aria-pressed="source === key"
          @click="source = key"
        >
          {{ label }}
        </button>
      </div>
      <v-autocomplete
        v-if="services.length"
        v-model="customer"
        label="Service"
        :items="services"
        variant="solo-filled"
        flat
        hide-details
        density="compact"
      />
    </div>
    <div class="charts" v-if="service?.rows.length">
      <MetricCard
        v-for="[title, icon, unit, series, states] of serviceCards"
        :key="title"
        v-bind="{ title, icon, unit, series, states }"
        :rows="service.rows"
        :start="service.start"
        :now="service.now"
        :gap="300000"
        :field="source === 'field'"
      />
    </div>
    <div v-else class="panel placeholder">
      <small>{{
        !customer
          ? 'No assigned active service.'
          : db.demo && source === 'collector'
            ? 'Hardware feed disabled in demo'
            : source === 'field'
              ? 'No field readings for this service and time range.'
              : 'No collector readings in this range.'
      }}</small>
    </div>
  </section>
</template>
<style scoped>
.telemetry {
  --violet: #7d54ce;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}
.night .telemetry {
  --violet: #b399ff;
}
.charts {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
.charts.pair {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.scope,
.ident,
.section-head,
.timegroup,
.placeholder,
.facts,
.placeholder span,
h2,
.switcher {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.scope,
.placeholder {
  padding: 14px 17px;
  justify-content: space-between;
}
.ident {
  flex-wrap: nowrap;
}
.server-icon {
  background: var(--soft);
  color: var(--blue);
  padding: 11px;
  border-radius: 12px;
}
h2 {
  font-size: 15px;
  font-weight: 750;
  letter-spacing: -0.3px;
  margin-right: auto;
}
.facts,
small {
  font-size: 11px;
  color: var(--dim);
  font-weight: 550;
  letter-spacing: 0;
}
.facts {
  margin-top: 3px;
  gap: 3px 12px;
}
.facts strong::before {
  display: inline-block;
  content: '';
  background: currentColor;
  height: 7px;
  width: 7px;
  border-radius: 50%;
  margin-right: 5px;
}
.caption {
  text-align: right;
  margin-top: -5px;
}
.section-head {
  margin-top: 4px;
  scroll-margin-top: 12px;
}
.section-head .v-input {
  max-width: 340px;
  min-width: 0;
  flex: 1 1 250px;
  font-size: 12px;
}
.switcher {
  background: var(--control);
  border-radius: 10px;
  padding: 4px;
  gap: 1px;
}
.switcher button {
  padding: 6px 10px;
  color: var(--dim);
  font-weight: 700;
  font-size: 12px;
  border-radius: 7px;
}
.switcher button[aria-pressed='true'] {
  color: var(--blue);
  background: var(--paper);
  box-shadow: 0 2px 5px #1320420c;
}
.placeholder span {
  font-size: 12px;
  font-weight: 600;
}
.placeholder svg,
h2 svg {
  color: var(--blue);
}
@media (max-width: 1180px) {
  .charts {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 700px) {
  .charts,
  .charts.pair {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 9px;
  }
  .scope,
  .placeholder {
    padding: 12px;
  }
  .section-head .v-input {
    max-width: 100%;
  }
  .server-icon {
    display: none;
  }
  .timegroup {
    justify-content: space-between;
    width: 100%;
  }
  .timegroup small {
    font-size: 10px;
  }
  .switcher button {
    padding: 6px 8px;
  }
  .caption {
    text-align: left;
  }
}
@media (max-width: 345px) {
  .charts,
  .charts.pair {
    grid-template-columns: 1fr;
  }
}
</style>
