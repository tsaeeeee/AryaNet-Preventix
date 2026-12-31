<script setup>
import { ref } from 'vue'
import { api, fmt, duration } from './format'
const props = defineProps({ job: Object, writable: Boolean })
const photos = ref([...(props.job.photos || [])]),
  error = ref(''),
  started = ref(props.job.started),
  busy = ref(false)
async function action(file) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    if (!file) {
      started.value = (await api('work/' + props.job.id + '/start', {})).started
      return
    }
    if (
      !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
      file.size > 12000000
    )
      throw Error('Choose a JPEG, WebP or PNG up to 12 MB.')
    const img = await createImageBitmap(file)
    const scale = Math.min(1, 1024 / Math.max(img.width, img.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.width * scale))
    canvas.height = Math.max(1, Math.round(img.height * scale))
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
    img.close()
    const photo = canvas.toDataURL('image/jpeg', 0.74)
    photos.value.push((await api('photos/' + props.job.id, { photo })).photo)
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <div class="evidence">
    <div v-if="started">
      <small>Started · {{ fmt(started, true) }}</small
      ><small v-if="job.finished"
        >Finished · {{ fmt(job.finished, true) }} ·
        {{
          duration((Date.parse(job.finished) - Date.parse(started)) / 1000)
        }}</small
      >
    </div>
    <button
      v-else-if="writable"
      type="button"
      class="secondary-action"
      :disabled="busy"
      @click="action()"
    >
      Start work
    </button>
    <div class="row wrap">
      <a
        v-for="photo of photos"
        :key="photo"
        :href="'/api/photos/' + photo"
        target="_blank"
        rel="noopener"
        ><img
          :src="'/api/photos/' + photo"
          width="90"
          height="72"
          alt="Field work photo"
      /></a>
    </div>
    <label v-if="writable && photos.length < 4" class="text-link"
      >{{ busy ? 'Saving…' : 'Attach job photo'
      }}<input
        type="file"
        class="job-upload"
        :disabled="busy"
        accept="image/jpeg,image/png,image/webp"
        @change="
          (e) => {
            if (e.target.files[0]) action(e.target.files[0])
            e.target.value = ''
          }
        "
    /></label>
    <small v-if="writable">Start time and photos are saved immediately.</small>
    <p v-if="error" class="red">{{ error }}</p>
  </div>
</template>
