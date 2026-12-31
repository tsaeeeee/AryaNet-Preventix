<script setup>
import { computed, ref, watch, onMounted, onUnmounted } from 'vue'
import { Activity, RadioTower } from '@lucide/vue'
import { api, fmt } from './format.js'
const props = defineProps({
  router: Boolean,
  db: Object,
  choice: Object,
  refreshKey: Number,
})
const emit = defineEmits(['expired'])
const targets = computed(() =>
  props.router
    ? props.db.routers.map((r) => ({
        title: r.name + ' · ' + r.site,
        value: r.name,
      }))
    : props.db.customers
        .filter((c) => c.state === 'Aktif')
        .map((c) => ({ title: c.name + ' · ' + c.id, value: c.id })),
)
const target = ref(null),
  source = ref(props.router ? 'zabbix' : 'collector'),
  minutes = ref(60)
const windows = [
  [15, '15m'],
  [60, '1h'],
  [360, '6h'],
  [1440, '24h'],
]
const options = props.router
  ? [
      ['Traffic', 'Mbps', ['rx', 'tx'], 1e6],
      ['Router uptime', 'h', ['uptime'], 3600],
    ]
  : [
      ['Optical RX', 'dBm', ['rx'], 1],
      ['Temperature', '°C', ['temp'], 1],
      ['PPP session', 'h', ['sessionUptime'], 3600],
      ['Device uptime', 'h', ['deviceUptime'], 3600],
      ['PPP status', 'state', ['ppp'], 1],
      ['Optical status', 'state', ['optic'], 1],
    ]
const labels = {
  ppp: 'PPP',
  optic: 'Optical signal',
  rx: 'RX',
  tx: 'TX',
  temp: 'Temperature',
  uptime: 'Uptime',
  sessionUptime: 'PPP',
  deviceUptime: 'Device',
}
const metric = ref(0),
  data = ref(null),
  error = ref(''),
  cursor = ref(null)
const unit = computed(() => options[metric.value][1])
const categories = computed(
  () =>
    ({
      ppp: ['Offline', 'Unknown', 'Online'],
      optic: ['LOS', 'Unknown', 'Normal'],
    })[options[metric.value][2][0]],
)
function reading(value) {
  return categories.value
    ? categories.value[value]
    : number(value) + ' ' + unit.value
}
const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jakarta',
  hour: '2-digit',
  minute: '2-digit',
})
const number = (n) =>
  Number(n.toPrecision(4)).toLocaleString('en-GB', { maximumFractionDigits: 5 })
let token = 0,
  timer
async function refresh() {
  if (!target.value || document.hidden) return
  const current = ++token
  try {
    const result = await api(
      'telemetry?' +
        new URLSearchParams({
          source: source.value,
          target: target.value,
          minutes: minutes.value,
        }),
    )
    if (current !== token) return
    data.value = result
    error.value = ''
  } catch (e) {
    if (current !== token) return
    data.value = null
    error.value = e.message
    if (e.code === 401) emit('expired')
  }
}
watch(
  targets,
  (list) => {
    if (!list.some((x) => x.value === target.value))
      target.value = list[0]?.value ?? null
  },
  { immediate: true },
)
watch(
  () => props.choice,
  (c) => {
    if (c) {
      target.value = c.target
      if (c.field) {
        source.value = 'field'
        metric.value = options.findIndex((o) => o[2][0] === c.field)
      }
    }
  },
  { immediate: true },
)
watch([target, source, minutes], () => {
  token++
  data.value = null
  error.value = ''
  cursor.value = null
  refresh()
})
watch(metric, () => (cursor.value = null))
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
const series = computed(() => {
  const [, , kinds, scale] = options[metric.value]
  return kinds.map((key, i) => {
    const points = []
    let previous = null
    for (const row of data.value?.rows || []) {
      if (props.router && row.kind !== key) continue
      const value = props.router
        ? row.value
        : categories.value
          ? categories.value.indexOf(row[key])
          : row[key]
      if (value == null || (categories.value && value < 0)) {
        previous = null
        continue
      }
      const connect =
        !categories.value &&
        source.value !== 'field' &&
        previous !== null &&
        row.at - previous <= 300000
      points.push({
        at: row.at,
        value: value / scale,
        connect,
        ppp: row.ppp,
        optic: row.optic,
        maintenance: row.maintenance,
      })
      previous = row.at
    }
    return { key, points, color: i ? 'var(--accent)' : 'var(--blue)' }
  })
})
const values = computed(() =>
  series.value.flatMap((s) => s.points.map((p) => p.value)),
)
const axis = computed(() => {
  if (categories.value) return { low: 0, range: 2 }
  const min = Math.min(...values.value),
    max = Math.max(...values.value)
  const pad =
    max === min ? Math.max(0.01, Math.abs(min) * 0.02) : (max - min) * 0.12
  const low =
    unit.value === 'dBm' || unit.value === '°C'
      ? min - pad
      : Math.max(0, min - pad)
  return { low, range: max + pad - low }
})
const x = (t) =>
  (1000 * (t - data.value.start)) / (data.value.now - data.value.start)
const y = (v) => 180 - (180 * (v - axis.value.low)) / axis.value.range
const lines = computed(() =>
  series.value.map((s) => ({
    ...s,
    path: s.points
      .map((p) => (p.connect ? 'L' : 'M') + x(p.at) + ' ' + y(p.value))
      .join(' '),
    dots: s.points.filter((p, i) => !p.connect && !s.points[i + 1]?.connect),
    point:
      cursor.value === null
        ? s.points.at(-1)
        : s.points.reduce(
            (best, p) =>
              !best ||
              Math.abs(x(p.at) - cursor.value) <
                Math.abs(x(best.at) - cursor.value)
                ? p
                : best,
            null,
          ),
  })),
)
const status = computed(() => {
  if (source.value === 'field')
    return props.db.demo ? 'Demo field log' : 'Field log'
  const latest = series.value.map((s) => s.points.at(-1)?.at)
  if (!latest.some(Boolean)) return 'No readings'
  if (latest.some((at) => !at)) return 'Partial data'
  return latest.some((at) => data.value.now - at > 300000) ? 'Stale' : 'Current'
})
function inspect(e) {
  const bounds = e.currentTarget.getBoundingClientRect()
  cursor.value = Math.min(
    1000,
    Math.max(0, (1000 * (e.clientX - bounds.left)) / bounds.width),
  )
}
function step(n) {
  const times = [
    ...new Set(series.value.flatMap((s) => s.points.map((p) => x(p.at)))),
  ].sort((a, b) => a - b)
  const t = cursor.value ?? 1000
  cursor.value =
    n > 0
      ? (times.find((x) => x > t) ?? times.at(-1))
      : (times.findLast((x) => x < t) ?? times[0])
}
</script>
<template>
  <section class="panel telemetry">
    <div class="tele-top">
      <h2>
        <Activity :size="19" />
        {{ router ? 'Zabbix history' : 'Service history' }}
      </h2>
      <div class="switcher" v-if="!router">
        <button
          v-for="[id, name] of [
            ['collector', 'Collector'],
            ['field', 'Field log'],
          ]"
          :key="id"
          :aria-pressed="source === id"
          @click="source = id"
        >
          {{ name }}
        </button>
      </div>
      <div class="switcher">
        <button
          v-for="[n, title] of windows"
          :key="n"
          :aria-pressed="minutes === n"
          @click="minutes = n"
        >
          {{ title }}
        </button>
      </div>
    </div>
    <div v-if="targets.length" class="choices">
      <v-autocomplete
        v-model="target"
        :label="router ? 'Network device' : 'Service'"
        :items="targets"
        variant="solo-filled"
        flat
        hide-details
        density="compact"
      />
      <select aria-label="Chart metric" v-model="metric">
        <option v-for="(v, i) of options" :key="i" :value="i">
          {{ v[0] }}{{ v[1] === 'state' ? '' : ' (' + v[1] + ')' }}
        </option>
      </select>
    </div>
    <template v-if="values.length">
      <div class="legends">
        <div v-for="s of lines" :key="s.key">
          <b :style="{ color: s.color }"
            >{{ labels[s.key] }} ·
            {{ s.point ? reading(s.point.value) : 'No readings' }}</b
          >
          <small v-if="s.point"
            >{{ fmt(s.point.at, true) }} WIB
            {{ s.point.ppp && s.key !== 'ppp' ? ' · ' + s.point.ppp : ''
            }}{{
              s.point.optic && s.key !== 'optic' ? ' · ' + s.point.optic : ''
            }}{{ s.point.maintenance ? ' · Maintenance' : '' }}</small
          >
        </div>
        <span class="fresh" :class="{ good: status === 'Current' }">{{
          status
        }}</span>
      </div>
      <div
        class="sample-plot"
        tabindex="0"
        role="group"
        aria-label="Inspect samples with the left and right arrow keys"
        @pointermove="inspect"
        @pointerdown="inspect"
        @pointerleave="cursor = null"
        @keydown.left.prevent="step(-1)"
        @keydown.right.prevent="step(1)"
        @blur="cursor = null"
      >
        <span
          v-for="i in categories ? 3 : 5"
          :key="i"
          class="sample-grid"
          :style="{ top: (i - 1) * (categories ? 50 : 25) + '%' }"
          ><small>{{
            categories
              ? categories[3 - i]
              : number(axis.low + (axis.range * (5 - i)) / 4)
          }}</small></span
        >
        <svg
          viewBox="0 0 1000 180"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <g
            v-for="s of lines"
            :key="s.key"
            :stroke="s.color"
            stroke-linecap="round"
          >
            <path
              :d="s.path"
              fill="none"
              stroke-width="2.25"
              vector-effect="non-scaling-stroke"
            />
            <path
              v-if="s.dots.length"
              :d="
                s.dots
                  .map((p) => 'M' + x(p.at) + ' ' + y(p.value) + 'h0.01')
                  .join(' ')
              "
              stroke-width="6"
              vector-effect="non-scaling-stroke"
            />
          </g>
        </svg>
        <template v-for="s of lines" :key="s.key"
          ><span
            class="pin"
            v-if="s.point"
            :style="{
              left: x(s.point.at) / 10 + '%',
              top: y(s.point.value) / 1.8 + '%',
              background: s.color,
            }"
          ></span
        ></template>
      </div>
      <div class="time-axis">
        <small v-for="i in 5" :key="i">{{
          clock.format(data.start + ((i - 1) * (data.now - data.start)) / 4)
        }}</small>
      </div>
      <p>
        {{
          source === 'field'
            ? 'Individual field observations'
            : categories
              ? 'Recorded states only'
              : 'Readings more than five minutes apart are shown separately'
        }}
        · WIB · Refreshes every 15s
      </p>
    </template>
    <div v-else class="no-points">
      <RadioTower :size="23" />
      <b>{{
        error ||
        (!targets.length
          ? 'No devices or services in scope'
          : !target
            ? 'Select a target'
            : !data
              ? 'Loading readings…'
              : db.demo && source !== 'field'
                ? 'Hardware feed disabled in demo'
                : 'No readings in this period')
      }}</b>
      <span v-if="!error && target && data">{{
        db.demo && source !== 'field'
          ? router
            ? 'Only connected Zabbix items appear here.'
            : 'Select Field log to inspect manually recorded samples.'
          : 'Try a different metric or time range.'
      }}</span>
    </div>
  </section>
</template>
<style scoped>
.telemetry {
  padding: 20px 22px;
  display: grid;
  gap: 16px;
  grid-template-columns: minmax(0, 1fr);
}
.tele-top,
.tele-top h2,
.legends,
.choices,
.time-axis,
.switcher {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.tele-top h2 {
  margin-right: auto;
  font-size: 16px;
  letter-spacing: -0.4px;
}
.tele-top h2 svg {
  color: var(--accent);
}
.switcher {
  background: var(--soft);
  gap: 2px;
  padding: 4px;
  border-radius: 10px;
}
.switcher button {
  font-weight: 650;
  color: var(--dim);
  font-size: 12px;
  padding: 6px 11px;
  border-radius: 7px;
}
.switcher button[aria-pressed='true'] {
  color: var(--blue);
  background: var(--paper);
  box-shadow: 0 2px 7px #0c284016;
}
.choices > .v-input {
  flex: 1 1 220px;
  min-width: 0;
}
.choices select:focus {
  outline: none;
  background: var(--focus);
}
.choices select {
  border: 0;
  background: var(--control);
  padding: 10px 14px;
  border-radius: 9px;
  appearance: auto;
  font-weight: 650;
  min-height: 40px;
  max-width: 100%;
}
.legends {
  gap: 12px 26px;
}
.legends b {
  font-size: 15px;
}
.legends small {
  display: block;
  margin-top: 3px;
}
.telemetry small,
.telemetry p,
.no-points,
.fresh {
  color: var(--dim);
  font-size: 11px;
}
.fresh {
  margin-left: auto;
  padding: 6px 11px;
  background: var(--soft);
  font-weight: 700;
  border-radius: 20px;
}
.fresh.good {
  color: var(--pos);
}
.sample-plot {
  position: relative;
  margin: 8px 15px 0 62px;
  height: 180px;
  touch-action: pan-y;
  cursor: crosshair;
}
.sample-plot:focus {
  outline: none;
  background: var(--soft);
  border-radius: 8px;
}
.sample-plot svg {
  width: 100%;
  height: 100%;
  position: relative;
  overflow: visible;
  display: block;
}
.sample-grid {
  position: absolute;
  width: 100%;
  height: 1px;
  background: var(--track);
}
.sample-grid small {
  position: absolute;
  right: calc(100% + 10px);
  transform: translateY(-50%);
}
.pin {
  position: absolute;
  width: 9px;
  height: 9px;
  transform: translate(-50%, -50%);
  box-shadow: 0 0 0 3px var(--paper);
  border-radius: 50%;
}
.time-axis {
  margin-left: 48px;
  justify-content: space-between;
}
.no-points {
  background: var(--soft);
  display: grid;
  justify-items: center;
  gap: 6px;
  padding: 22px 8px;
  text-align: center;
  border-radius: 10px;
  font-size: 12px;
}
.no-points b {
  color: var(--ink);
  font-size: 14px;
}
@media (max-width: 620px) {
  .telemetry {
    padding: 14px;
    gap: 12px;
  }
  .tele-top h2,
  .choices select {
    width: 100%;
  }
  .switcher button {
    font-size: 11px;
    padding: 6px;
  }
  .tele-top {
    justify-content: space-between;
    gap: 6px;
  }
  .time-axis small:nth-child(even) {
    display: none;
  }
  .sample-plot {
    height: 141px;
  }
  .fresh {
    margin-left: 0;
  }
}
</style>
