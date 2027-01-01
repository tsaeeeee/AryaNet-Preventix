<script setup>
import { onMounted, ref, onUnmounted } from 'vue'
import { api, fmt } from './format.js'
defineProps({ db: Object })
const data = ref(null),
  error = ref(''),
  busy = ref(false)
async function load(channel) {
  if (busy.value) return
  busy.value = true
  try {
    if (channel) await api('retry/' + channel, {})
    data.value = await api('system')
    error.value = ''
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}
onMounted(() => load())
const t = setInterval(() => {
  if (!document.hidden) load()
}, 30000)
onUnmounted(() => clearInterval(t))
</script>
<template>
  <p v-if="error" role="alert" class="red">{{ error }}</p>
  <template v-if="data">
    <section class="panel listing">
      <div class="bar row space">
        <h2>Application & database</h2>
        <b :class="data.ok ? 'green' : 'red'">{{
          data.ok ? 'Healthy' : 'Check required'
        }}</b>
      </div>
      <p v-if="!data.scheduled" class="note">
        Automatic backups, billing scheduler and external delivery are disabled
        in this environment.
      </p>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Process</th>
              <th>Last check</th>
              <th>Last success</th>
              <th>State</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="j in data.jobs" :key="j.job">
              <td>{{ j.job }}</td>
              <td>{{ fmt(j.checked, true) }}</td>
              <td>{{ fmt(j.success, true) }}</td>
              <td>{{ j.failure || (j.late ? 'Overdue' : 'OK') }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
    <section class="panel listing">
      <div class="bar"><h2>Delivery queue</h2></div>
      <p v-if="!data.queue.length" class="note">No delivery history.</p>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Destination</th>
              <th>Unsent</th>
              <th>Failed</th>
              <th>Last confirmation</th>
              <th>Connection</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="q in data.queue" :key="q.channel">
              <td>
                {{
                  q.channel === 'sheets' ? 'Cash spreadsheet' : 'Message drafts'
                }}
              </td>
              <td>{{ q.total - q.delivered }}</td>
              <td>{{ q.failed }}</td>
              <td>{{ fmt(q.latest, true) }}</td>
              <td>
                {{
                  data.channels.includes(q.channel) ? 'Configured' : 'Disabled'
                }}
                <button
                  v-if="
                    !db.readOnly &&
                    q.failed &&
                    data.channels.includes(q.channel)
                  "
                  class="text-link"
                  :disabled="busy"
                  @click="load(q.channel)"
                >
                  Retry failures
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </template>
</template>
