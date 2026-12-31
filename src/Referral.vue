<script setup>
import { ref, onMounted } from 'vue'
import { api, rp } from './format'
const props = defineProps({ code: String })
const plans = ref([]),
  error = ref(''),
  done = ref(false),
  busy = ref(false),
  form = ref({})
const endpoint = 'referral/' + props.code
onMounted(async () => {
  try {
    plans.value = (await api(endpoint)).plans
  } catch (e) {
    error.value = e.message
  }
})
async function submit() {
  if (busy.value) return
  busy.value = true
  try {
    await api(endpoint, form.value)
    done.value = true
    form.value = {}
    error.value = ''
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <div class="intake">
    <form class="panel" @submit.prevent="submit">
      <img src="/aryanet.png" width="94" alt="AryaNet" />
      <h1>{{ done ? 'Request received' : 'Request a connection' }}</h1>
      <p v-if="done">
        Our team will check network coverage before scheduling your
        installation.
      </p>
      <template v-else-if="plans.length">
        <p class="muted">
          Submit a coverage request. Your sales representative and the review
          team will see these details.
        </p>
        <v-text-field
          v-model="form.name"
          label="Full name"
          required
          maxlength="120"
        />
        <v-text-field
          v-model="form.phone"
          label="WhatsApp number"
          type="tel"
          required
        />
        <v-text-field v-model="form.area" label="Service area" required />
        <v-text-field
          v-model="form.address"
          label="Installation address"
          required
        />
        <v-select
          v-model="form.planId"
          label="Monthly plan"
          :items="
            plans.map((p) => ({
              title: p.name + ' · ' + rp(p.price),
              value: p.id,
            }))
          "
        />
        <v-btn
          color="primary"
          type="submit"
          :loading="busy"
          :disabled="!form.planId"
          >Request coverage review</v-btn
        >
      </template>
      <p v-else-if="!error">Checking available plans…</p>
      <p role="alert" v-if="error" class="red">{{ error }}</p>
    </form>
  </div>
</template>
