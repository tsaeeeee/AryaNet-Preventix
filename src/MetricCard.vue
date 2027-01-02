<script setup>
import { computed, ref, useId, watch } from 'vue'
const props = defineProps({
  title: String,
  icon: Object,
  series: Array,
  rows: Array,
  unit: String,
  now: Number,
  start: Number,
  ceiling: Number,
  gap: Number,
  states: Array,
  empty: String,
  field: Boolean,
})
const id = 'fill' + useId()
const cursor = ref(null)
watch(
  () => props.start,
  () => (cursor.value = null),
)
const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jakarta',
  hour: '2-digit',
  minute: '2-digit',
})
const stamp = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jakarta',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})
const lines = computed(() =>
  props.series.map(([key, name, color, scale = 1]) => {
    const points = []
    let prev
    for (const row of props.rows) {
      if (row.kind && row.kind !== key) continue
      const raw = row.kind ? row.value : row[key]
      const v = props.states ? props.states.indexOf(raw) : raw
      if (!Number.isFinite(v) || (props.states && v < 0)) {
        prev = null
        continue
      }
      points.push({
        at: row.at,
        v: v / scale,
        link: !!prev && !props.field && row.at - prev <= props.gap,
      })
      prev = row.at
    }
    return { name, color, points }
  }),
)
const values = computed(() =>
  lines.value.flatMap((l) => l.points.map((p) => p.v)),
)
const bounds = computed(() => {
  const v = values.value
  if (!v.length) return [0, 1]
  if (props.states) return [0, props.states.length - 1]
  if (props.ceiling > 0) return [0, props.ceiling]
  const lo = Math.min(...v),
    hi = Math.max(...v)
  const pad = Math.max(0.001, (hi - lo) * 0.14, Math.abs(hi) * 0.02)
  return [lo < 0 ? lo - pad : Math.max(0, lo - pad), hi + pad]
})
const x = (at) => (1000 * (at - props.start)) / (props.now - props.start)
const y = (v) =>
  98 - (96 * (v - bounds.value[0])) / (bounds.value[1] - bounds.value[0])
const paths = computed(() =>
  lines.value.map((l) => {
    const segments = []
    const dots = []
    for (const p of l.points) {
      if (!p.link) segments.push([])
      segments.at(-1).push(p)
    }
    let path = '',
      fill = ''
    for (const part of segments) {
      if (part.length === 1) {
        dots.push(part[0])
        continue
      }
      const d =
        'M' +
        part.map((p) => x(p.at).toFixed(2) + ' ' + y(p.v).toFixed(2)).join('L')
      path += d
      fill += d + 'L' + x(part.at(-1).at) + ' 100L' + x(part[0].at) + ' 100Z'
    }
    return { ...l, path, fill, dots }
  }),
)
const times = computed(() =>
  [...new Set(lines.value.flatMap((l) => l.points.map((p) => p.at)))].sort(
    (a, b) => a - b,
  ),
)
const selected = computed(() =>
  lines.value.map((l) => {
    const p =
      cursor.value === null
        ? l.points.at(-1)
        : l.points.reduce(
            (a, p) =>
              !a ||
              Math.abs(a.at - cursor.value) > Math.abs(p.at - cursor.value)
                ? p
                : a,
            null,
          )
    return {
      ...l,
      p:
        p &&
        (cursor.value === null ||
          Math.abs(p.at - cursor.value) <= Math.min(props.gap, 60000))
          ? p
          : null,
    }
  }),
)
function label(n) {
  if (props.states) return props.states[n]
  return Number(n.toFixed(Math.abs(n) < 0.1 ? 4 : 2)).toLocaleString('en-GB', {
    maximumFractionDigits: 4,
  })
}
function point(e) {
  const b = e.currentTarget.getBoundingClientRect()
  const t =
    props.start + ((props.now - props.start) * (e.clientX - b.left)) / b.width
  cursor.value = times.value.reduce((a, p) =>
    Math.abs(p - t) < Math.abs(a - t) ? p : a,
  )
}
function step(d) {
  const a = times.value
  const index = cursor.value === null ? a.length - 1 : a.indexOf(cursor.value)
  cursor.value = a[Math.max(0, Math.min(a.length - 1, index + d))]
}
</script>
<template>
  <article class="panel meter">
    <div class="meter-head">
      <component :is="icon" :size="16" :style="{ color: series[0][2] }" />
      <h3>{{ title }}</h3>
      <small v-if="cursor !== null">{{ stamp.format(cursor) }}</small>
      <small class="capacity" v-else-if="ceiling > 0"
        >of {{ label(ceiling) }} {{ unit }}</small
      >
      <small v-else-if="times.length && now - times.at(-1) > 300000 && !field"
        >Stale</small
      >
    </div>
    <div class="readings">
      <span v-for="l in selected" :key="l.name"
        ><small v-if="l.name"
          ><i :style="{ background: l.color }" />{{ l.name }}</small
        >
        <b>{{ l.p ? label(l.p.v) : '—' }}</b>
        <small v-if="l.p">{{ unit }}</small></span
      >
    </div>
    <div
      v-if="values.length"
      class="sample-plot"
      role="group"
      tabindex="0"
      :aria-label="
        title + ' history. Use left and right arrow keys to inspect samples.'
      "
      @pointermove="point"
      @pointerdown="point"
      @pointerleave="cursor = null"
      @blur="cursor = null"
      @keydown.left.prevent="step(-1)"
      @keydown.right.prevent="step(1)"
      @keydown.esc="cursor = null"
    >
      <div
        v-for="k of [0, 1, 2]"
        :key="k"
        class="gridline"
        :style="{ top: 2 + 48 * k + '%' }"
      >
        <small>{{
          label(bounds[1] - ((bounds[1] - bounds[0]) * k) / 2)
        }}</small>
      </div>
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient :id="id" x1="0" x2="0" y1="0" y2="1">
            <stop :stop-color="series[0][2]" stop-opacity=".3" />
            <stop offset="1" :stop-color="series[0][2]" stop-opacity=".04" />
          </linearGradient>
        </defs>
        <g v-for="(l, i) in paths" :key="i">
          <path v-if="i === 0" :d="l.fill" :fill="'url(#' + id + ')'" />
          <path
            :d="l.path"
            :stroke="l.color"
            fill="none"
            stroke-width="1.7"
            vector-effect="non-scaling-stroke"
            stroke-linejoin="round"
          />
          <path
            v-if="l.dots.length"
            :d="
              l.dots.map((p) => 'M' + x(p.at) + ' ' + y(p.v) + 'h0.01').join('')
            "
            :stroke="l.color"
            stroke-linecap="round"
            stroke-width="4"
            vector-effect="non-scaling-stroke"
          />
        </g>
      </svg>
      <div
        v-if="cursor !== null"
        class="cursor"
        :style="{ left: x(cursor) / 10 + '%' }"
      ></div>
      <template v-for="(l, i) in selected" :key="i"
        ><em
          v-if="l.p"
          :style="{
            left: x(l.p.at) / 10 + '%',
            top: y(l.p.v) + '%',
            background: l.color,
          }"
      /></template>
    </div>
    <div v-else class="blank">{{ empty || 'No samples in this range' }}</div>
    <footer v-if="values.length">
      <small>{{ clock.format(start) }}</small><small>{{
        clock.format((start + now) / 2)
      }}</small
      ><small>{{ clock.format(now) }}</small>
    </footer>
  </article>
</template>
<style scoped>
.meter {
  padding: 14px 16px 10px;
  min-width: 0;
}
.meter-head,
.readings,
.readings span,
footer {
  display: flex;
  align-items: center;
  gap: 7px;
}
.meter-head h3 {
  font-size: 13px;
  letter-spacing: -0.2px;
}
.meter-head small {
  margin-left: auto;
}
small,
.blank {
  font-size: 11px;
  color: var(--dim);
  font-weight: 550;
}
.readings {
  min-height: 34px;
  flex-wrap: wrap;
  gap: 2px 14px;
  margin: 2px 0 7px;
}
.readings span {
  gap: 4px;
  align-items: baseline;
}
.readings b {
  font-size: 19px;
  font-weight: 720;
  letter-spacing: -0.45px;
}
.readings span:not(:only-child) b {
  font-size: 15px;
}
i {
  display: inline-block;
  height: 7px;
  width: 7px;
  border-radius: 50%;
  margin-right: 4px;
}
.sample-plot {
  height: 72px;
  position: relative;
  cursor: crosshair;
  margin: 0 5px 0 46px;
  touch-action: pan-y;
}
.sample-plot svg {
  width: 100%;
  height: 100%;
  position: absolute;
  overflow: visible;
  pointer-events: none;
}
.gridline,
.cursor {
  background: var(--track);
  position: absolute;
  width: 100%;
  height: 1px;
}
.gridline small {
  position: absolute;
  right: calc(100% + 8px);
  transform: translateY(-50%);
  font-size: 10px;
}
.cursor {
  height: 100%;
  width: 1px;
  background: var(--dim);
}
em {
  position: absolute;
  transform: translate(-50%, -50%);
  width: 6px;
  height: 6px;
  border-radius: 50%;
  box-shadow: 0 0 0 2px var(--paper);
}
footer {
  justify-content: space-between;
  margin: 7px 0 0 36px;
}
footer small {
  font-size: 10px;
}
.blank {
  background: var(--soft);
  min-height: 95px;
  display: grid;
  place-items: center;
  text-align: center;
  padding: 8px;
  border-radius: 8px;
}
@media (max-width: 700px) {
  .meter {
    padding: 11px 10px 8px;
    display: flex;
    flex-direction: column;
  }
  .meter-head {
    gap: 4px;
    flex-wrap: wrap;
  }
  .meter-head h3 {
    font-size: 12px;
  }
  .meter-head svg {
    width: 14px;
  }
  .meter-head small {
    font-size: 10px;
  }
  .meter-head .capacity {
    display: none;
  }
  .readings {
    gap: 3px 7px;
    min-height: 39px;
    align-content: center;
    margin: 3px 0 6px;
  }
  .readings span {
    gap: 2px;
  }
  .readings b {
    font-size: 16px;
  }
  .readings span:not(:only-child) b {
    font-size: 12px;
  }
  small {
    font-size: 10px;
  }
  .sample-plot {
    height: 48px;
    margin: auto 3px 0;
  }
  .gridline small,
  footer small:nth-child(2) {
    display: none;
  }
  footer {
    margin: 6px 0 0;
  }
  .blank {
    min-height: 64px;
    padding: 4px;
  }
}
</style>
