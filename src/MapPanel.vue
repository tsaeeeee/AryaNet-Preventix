<script setup>
import { computed, ref } from 'vue'
import { fmt } from './format'
const props = defineProps({ assets: Array })
const selected = ref(null)
const points = computed(() => {
  const list = props.assets
  if (!list.length) return []
  const mid = (key) => {
    const a = list.map((v) => v[key])
    return (Math.min(...a) + Math.max(...a)) / 2
  }
  const cy = mid('lat'),
    cx = mid('lon'),
    cos = Math.cos((cy * Math.PI) / 180)
  const range = Math.max(
    0.00001,
    ...list.map((a) =>
      Math.max(Math.abs(a.lat - cy) / 111, (Math.abs(a.lon - cx) * cos) / 312),
    ),
  )
  return list.map((a) => ({
    ...a,
    x: 400 + ((a.lon - cx) * cos) / range,
    y: 149 - (a.lat - cy) / range,
  }))
})
const current = computed(
  () =>
    points.value.find(
      (a) => a.name === selected.value?.name && a.area === selected.value?.area,
    ) || points.value[0],
)
const links = computed(() =>
  points.value
    .map((a) => [
      a,
      points.value.find((b) => a.parent === b.name && a.area === b.area),
    ])
    .filter((a) => a[1]),
)
</script>
<template>
  <section v-if="current" class="panel map">
    <svg viewBox="0 0 800 300" aria-label="Geographic network layout">
      <defs>
        <pattern id="grid" width="36" height="36" patternUnits="userSpaceOnUse">
          <path
            d="M36 0H0V36"
            fill="none"
            stroke="currentColor"
            opacity=".07"
          />
        </pattern>
      </defs>
      <rect width="800" height="300" fill="url(#grid)" />
      <text x="20" y="29" fill="currentColor" font-size="13">N ↑</text>
      <line
        v-for="[a, b] in links"
        :key="a.area + a.name"
        :x1="a.x"
        :x2="b.x"
        :y1="a.y"
        :y2="b.y"
        stroke="var(--blue)"
        stroke-width="2"
        opacity=".6"
      />
      <g
        v-for="a of points"
        :key="a.area + a.name"
        :transform="'translate(' + a.x + ' ' + a.y + ')'"
        tabindex="0"
        role="button"
        :aria-label="a.name"
        @click="selected = a"
        @keydown.enter="selected = a"
      >
        <circle
          r="19"
          :fill="current === a ? 'var(--accent)' : 'var(--blue)'"
          opacity=".16"
        />
        <circle r="9" :fill="current === a ? 'var(--accent)' : 'var(--blue)'" />
        <text
          y="30"
          text-anchor="middle"
          fill="currentColor"
          font-size="14"
          font-weight="700"
        >
          {{ a.name.slice(0, 18) }}
        </text>
      </g>
    </svg>
    <div class="map-info">
      <small>{{ current.kind }} · {{ current.area }}</small>
      <h2>{{ current.name }}</h2>
      <p>{{ current.specification }}</p>
      <b>{{ current.available }} / {{ current.ports }} free ports</b>
      <p>
        {{ current.used }} used · {{ current.reserved }} reserved ·
        {{ current.damaged }} damaged
      </p>
      <p v-if="current.onu">ONU · {{ current.onu }}</p>
      <p class="red" v-if="current.alarm">{{ current.alarm }}</p>
      <small>{{ current.lat.toFixed(6) }}, {{ current.lon.toFixed(6) }}</small
      ><small>{{ fmt(current.sampled, true) }} · {{ current.status }}</small>
    </div>
  </section>
</template>
