<script setup>
import { onMounted, onUnmounted, ref, nextTick } from 'vue'
import { X } from '@lucide/vue'
import { api, fmt } from './format'
const { ticket, db } = defineProps({ ticket: Object, db: Object })
defineEmits(['close'])
const state = ref(null),
  draft = ref(''),
  busy = ref(false),
  error = ref(''),
  body = ref(),
  older = ref([]),
  hasOlder = ref(false)
const path = 'conversations/' + ticket.id
let timer,
  loading = false
async function read(previous = false) {
  if (loading) return
  loading = true
  try {
    const s = await api(
      path +
        (previous
          ? '?before=' + (older.value[0] || state.value.messages[0]).id
          : ''),
    )
    if (previous) {
      older.value = [...s.messages, ...older.value]
      hasOlder.value = s.messages.length === 50
      return
    }
    const jump =
      !state.value || state.value.messages.at(-1)?.id !== s.messages.at(-1)?.id
    if (jump) {
      older.value = []
      hasOlder.value = s.messages.length === 50
    }
    state.value = s
    if (jump) {
      await nextTick()
      if (body.value) body.value.scrollTop = body.value.scrollHeight
    }
  } catch (e) {
    state.value = null
    older.value = []
    error.value = e.message
  } finally {
    loading = false
  }
}
async function send() {
  if (!draft.value.trim() || busy.value) return
  busy.value = true
  error.value = ''
  try {
    await api(path, { message: draft.value })
    draft.value = ''
    await read()
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}
onMounted(() => {
  read()
  timer = setInterval(() => {
    if (!document.hidden && !busy.value && !state.value?.closed) read()
  }, 7500)
})
onUnmounted(() => clearInterval(timer))
</script>
<template>
  <v-dialog
    :model-value="true"
    max-width="580"
    @update:model-value="$emit('close')"
  >
    <form class="modal" @submit.prevent="send">
      <header class="row space">
        <div>
          <small>Ticket conversation</small>
          <h2>{{ ticket.id }}</h2>
        </div>
        <button
          class="icon"
          aria-label="Close"
          type="button"
          @click="$emit('close')"
        >
          <X :size="19" />
        </button>
      </header>
      <div class="body" ref="body">
        <template v-if="state">
          <p class="note">
            {{
              state.archived
                ? 'Archived conversation'
                : state.closed
                  ? 'Closed · Messages are archived 90 days after closure.'
                  : 'Messages here are visible to the customer. Never share passwords or authentication codes.'
            }}
          </p>
          <b v-if="state.opening">{{ state.opening }}</b>
          <button
            class="text-link"
            type="button"
            v-if="hasOlder"
            @click="read(true)"
          >
            Earlier messages
          </button>
          <div class="thread">
            <article
              v-for="m in [...older, ...state.messages]"
              :key="m.id"
              :class="{ mine: m.mine }"
            >
              <small
                >{{ m.mine ? 'You' : m.sender }} ·
                {{ fmt(m.created, true) }}</small
              >
              <p>{{ m.message }}</p>
            </article>
          </div>
        </template>
        <p v-if="error" role="alert" class="red">{{ error }}</p>
      </div>
      <footer v-if="state && !state.closed && !db.readOnly" class="row">
        <v-textarea
          label="Message"
          v-model="draft"
          maxlength="1500"
          rows="2"
          :disabled="busy"
        /><v-btn
          color="primary"
          type="submit"
          :loading="busy"
          :disabled="!draft.trim()"
          >Send</v-btn
        >
      </footer>
    </form>
  </v-dialog>
</template>
