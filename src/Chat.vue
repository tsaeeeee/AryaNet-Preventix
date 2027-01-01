<script setup>
import { computed, ref, onMounted, onUnmounted, watch, nextTick } from 'vue'
import {
  ArrowLeft,
  Paperclip,
  ArrowDown,
  Check,
  Clock3,
  Search,
  Send,
  Smile,
  X,
  MessagesSquare,
  LockKeyhole,
} from '@lucide/vue'
import { api, fmt, initials, labelFor } from './format.js'
import { resizePhoto } from './photo.js'
import { chatRequestId } from './chat-request.js'
const pictures = ref({}),
  preparing = ref(false)
async function attach(e) {
  const file = e.target.files[0],
    id = focusId.value
  e.target.value = ''
  if (!file || !id) return
  preparing.value = true
  try {
    pictures.value[id] = await resizePhoto(file)
  } catch (err) {
    if (id === focusId.value) error.value = err.message
  } finally {
    preparing.value = false
  }
}
const props = defineProps({ db: Object, ticket: String, refreshKey: Number })
const emit = defineEmits(['unread', 'expired'])
const list = ref([]),
  focusId = ref(''),
  query = ref(''),
  filter = ref('All'),
  error = ref(''),
  loading = ref(true),
  sending = ref(false)
const loaded = ref(false),
  messages = ref([]),
  history = ref(null),
  composer = ref(null),
  older = ref(false),
  backfill = ref(false),
  archived = ref(false),
  emojiOpen = ref(false)
const drafts = ref({}),
  pending = new Map(),
  away = ref(false),
  arrived = ref(false)
const customer = props.db.me.role === 'Customer'
const owner = props.db.me.role === 'Owner'
const active = computed(() => list.value.find((t) => t.id === focusId.value))
const draft = computed({
  get: () => drafts.value[focusId.value] || '',
  set: (value) => {
    drafts.value[focusId.value] = value
  },
})
const filtered = computed(() =>
  list.value.filter(
    (t) =>
      (filter.value === 'All' ||
        (filter.value === 'Open' && !t.closed) ||
        (filter.value === 'Closed' && t.closed) ||
        (filter.value === 'Unread' && t.unread)) &&
      [t.name, t.id, labelFor(t.kind), t.preview, t.customer]
        .join(' ')
        .toLowerCase()
        .includes(query.value.trim().toLowerCase()),
  ),
)
const time = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jakarta',
  hour: '2-digit',
  minute: '2-digit',
})
const date = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jakarta',
  day: 'numeric',
  month: 'short',
})
const onDay = (t) => (fmt(t) === fmt(new Date()) ? 'Today' : fmt(t))
const clock = (t) => time.format(new Date(t))
const stamp = (t) =>
  onDay(t) === 'Today' ? clock(t) : date.format(new Date(t))
const avatar = (t) => (customer ? 'AN' : initials(t.name))
const emojis = [
  '👍',
  '🙏',
  '😊',
  '✅',
  '🙂',
  '👋',
  '⏳',
  '📍',
  '🛠️',
  '💡',
  '🎉',
  '🤝',
]
let pageToken = 0,
  timer,
  stopped = false,
  busy = false,
  queued = false,
  initial = true,
  readInFlight = false
function fail(e) {
  if (stopped) return
  if (e.code === 401) {
    emit('expired')
    return
  }
  if (e.code === 403 || e.code === 404) {
    select('')
    list.value = []
  }
  error.value = e.message
}
function counts() {
  emit(
    'unread',
    list.value.reduce((n, t) => n + t.unread, 0),
  )
}
function scrollPosition() {
  const el = history.value
  away.value = !!el && el.scrollHeight - el.scrollTop - el.clientHeight > 64
  if (!away.value) {
    arrived.value = false
    mark()
  }
}
function bottom() {
  if (history.value) history.value.scrollTop = history.value.scrollHeight
  scrollPosition()
}
async function mark() {
  const t = active.value,
    latest = messages.value.at(-1)?.id
  if (
    readInFlight ||
    !t?.unread ||
    latest == null ||
    latest !== t.latest ||
    props.db.readOnly ||
    document.hidden ||
    away.value ||
    archived.value ||
    stopped
  )
    return
  readInFlight = true
  try {
    await api('chats/' + t.id + '/read', { latest })
    const row = list.value.find((r) => r.id === t.id)
    if (row?.latest === latest) {
      row.unread = 0
      counts()
    }
  } catch (e) {
    fail(e)
  } finally {
    readInFlight = false
  }
}
async function pull(id, token, first = false) {
  const cursor = first ? null : messages.value.at(-1)?.id
  const s = await api('chats/' + id + (cursor ? '?after=' + cursor : ''))
  if (token !== pageToken || stopped) return
  loaded.value = true
  archived.value = s.archived
  const next = s.messages
  if (!cursor) {
    if (s.opening && !s.more)
      next.unshift({
        id: 0,
        created: active.value.created,
        sender: 'Customer',
        message: s.opening,
        mine: customer,
      })
    older.value = s.more
    messages.value = next
  } else {
    messages.value.push(...next.filter((m) => m.id > messages.value.at(-1).id))
    if (next.length && away.value) arrived.value = true
    if (s.more) queued = true
  }
  await nextTick()
  if (token !== pageToken) return
  if (!away.value || first) bottom()
  else scrollPosition()
}
async function loadOlder() {
  const el = history.value,
    token = pageToken
  if (backfill.value || !older.value || !el) return
  backfill.value = true
  try {
    const data = await api(
      'chats/' + focusId.value + '?before=' + messages.value[0].id,
    )
    if (token !== pageToken || stopped) return
    const h = el.scrollHeight
    if (!data.more && data.opening)
      data.messages.unshift({
        id: 0,
        created: active.value.created,
        sender: 'Customer',
        message: data.opening,
        mine: customer,
      })
    messages.value.unshift(...data.messages)
    older.value = data.more
    await nextTick()
    el.scrollTop += el.scrollHeight - h
  } catch (e) {
    if (token === pageToken) fail(e)
  } finally {
    backfill.value = false
  }
}
function select(id) {
  pageToken++
  loaded.value = false
  focusId.value = id
  messages.value = []
  older.value = false
  archived.value = false
  away.value = false
  arrived.value = false
  emojiOpen.value = false
  error.value = ''
  if (id) {
    nextTick(resize)
    refresh()
  }
}
async function refresh() {
  if (stopped || document.hidden) return
  if (busy) {
    queued = true
    return
  }
  busy = true
  const token = pageToken
  try {
    const rows = await api('chats')
    if (stopped || token !== pageToken) return
    list.value = rows
    counts()
    error.value = ''
    if (initial) {
      initial = false
      if (props.ticket && rows.some((r) => r.id === props.ticket))
        focusId.value = props.ticket
      else if (props.ticket) {
        error.value = 'This chat is no longer available.'
      } else if (!window.matchMedia('(max-width: 760px)').matches)
        focusId.value =
          (
            rows.find((t) => t.unread && !t.closed) ||
            rows.find((t) => !t.closed) ||
            rows[0]
          )?.id || ''
    }
    if (focusId.value && !active.value) {
      select('')
      return
    }
    if (active.value) {
      const t = active.value
      if (
        !loaded.value ||
        t.latest > (messages.value.at(-1)?.id || 0) ||
        (!archived.value &&
          t.closed &&
          Date.now() - Date.parse(t.closed) >= 90 * 86400000)
      )
        await pull(t.id, token, !messages.value.length)
      else mark()
    }
  } catch (e) {
    if (token === pageToken) fail(e)
  } finally {
    loading.value = false
    busy = false
    if (queued && !stopped) {
      queued = false
      refresh()
    }
  }
}
function resize() {
  const el = composer.value
  if (el) {
    el.style.height = 'auto'
    el.style.height = Math.min(126, el.scrollHeight) + 'px'
  }
}
function addEmoji(e) {
  if (draft.value.length + e.length <= 1500) draft.value += e
  emojiOpen.value = false
  nextTick(() => {
    composer.value?.focus()
    resize()
  })
}
function enter(e) {
  if (!e.isComposing && !e.shiftKey) {
    e.preventDefault()
    send()
  }
}
async function send() {
  const t = active.value,
    photo = pictures.value[t?.id],
    body = draft.value.trim() || (photo ? 'Photo' : '')
  if (
    preparing.value ||
    !body ||
    sending.value ||
    !t ||
    t.closed ||
    props.db.readOnly
  )
    return
  const token = pageToken
  sending.value = true
  error.value = ''
  emojiOpen.value = false
  try {
    const previous = pending.get(t.id)
    const request =
      previous?.message === body && previous.photo === photo
        ? previous
        : { message: body, photo, request: chatRequestId() }
    pending.set(t.id, request)
    await api('chats/' + t.id, request)
    pending.delete(t.id)
    delete pictures.value[t.id]
    drafts.value[t.id] = ''
    if (token === pageToken) {
      away.value = false
      await refresh()
      await nextTick()
      bottom()
    }
  } catch (e) {
    if (token === pageToken) fail(e)
  } finally {
    sending.value = false
    if (token === pageToken) {
      await nextTick()
      composer.value?.focus()
      resize()
    }
  }
}
watch(
  () => props.ticket,
  (id) => {
    if (id) select(id)
  },
)
watch(() => props.refreshKey, refresh)
onMounted(() => {
  refresh()
  timer = setInterval(refresh, 5000)
  document.addEventListener('visibilitychange', refresh)
})
onUnmounted(() => {
  stopped = true
  pageToken++
  clearInterval(timer)
  document.removeEventListener('visibilitychange', refresh)
})
</script>
<template>
  <section :class="['panel chat-shell', { 'has-thread': active }]">
    <aside class="chat-inbox">
      <div class="chat-tools">
        <label class="chat-search"
          ><Search :size="16" /><input
            v-model="query"
            type="search"
            placeholder="Search chats or ticket IDs"
            aria-label="Search chats"
        /></label>
        <div class="chat-filters">
          <button
            v-for="v in db.readOnly
              ? ['All', 'Open', 'Closed']
              : ['All', 'Unread', 'Open', 'Closed']"
            :key="v"
            :aria-pressed="filter === v"
            @click="filter = v"
          >
            {{ v }}
          </button>
        </div>
      </div>
      <div class="chat-threads">
        <button
          v-for="t of filtered"
          :key="t.id"
          :class="[
            'chat-card',
            { selected: focusId === t.id, unseen: t.unread },
          ]"
          @click="select(t.id)"
          :aria-current="focusId === t.id"
        >
          <span class="chat-face">{{ avatar(t) }}</span>
          <span class="chat-contact"
            ><b>{{ t.name }}</b
            ><small>{{ labelFor(t.kind) }} · {{ t.id }}</small>
            <span class="chat-snippet"
              >{{ t.mine ? 'You · ' : ''
              }}{{
                t.preview || (t.closed ? 'Closed ticket' : 'Start a chat')
              }}</span
            >
          </span>
          <span class="chat-tail"
            ><time>{{ stamp(t.activity) }}</time
            ><strong v-if="t.unread">{{ t.unread }}</strong
            ><LockKeyhole v-else-if="t.closed" :size="13"
          /></span>
        </button>
        <p v-if="!filtered.length" class="chat-hint">
          {{ loading ? 'Loading chats…' : error || 'No matching chats.' }}
        </p>
      </div>
    </aside>
    <div v-if="!active" class="chat-welcome">
      <MessagesSquare :size="32" />
      <h2>{{ list.length ? 'Select a chat' : 'No chats yet' }}</h2>
      <span>{{
        error ||
        (list.length
          ? 'Pick a ticket to view its messages.'
          : 'Each service ticket has a separate chat.')
      }}</span>
    </div>
    <article v-else class="chat-active">
      <header class="chat-header">
        <button
          class="icon chat-back"
          aria-label="Back to chats"
          @click="select('')"
        >
          <ArrowLeft :size="19" />
        </button>
        <span class="chat-face">{{ avatar(active) }}</span>
        <div class="chat-contact">
          <b>{{ active.name }}</b>
          <small>{{ labelFor(active.kind) }} · {{ active.id }}</small>
        </div>
        <span :class="['tag', active.closed ? 'gold' : 'green']">{{
          archived ? 'Archived' : labelFor(active.status)
        }}</span>
      </header>
      <div
        class="chat-timeline"
        ref="history"
        @scroll="scrollPosition"
        role="log"
        aria-label="Chat messages"
        aria-live="polite"
      >
        <button
          v-if="older"
          class="chat-day"
          :disabled="backfill"
          @click="loadOlder"
        >
          Earlier messages
        </button>
        <span v-else class="chat-day"
          ><Clock3 :size="13" /> Ticket opened ·
          {{ fmt(active.created, true) }}</span
        >
        <p v-if="!messages.length && !loading && loaded" class="chat-hint">
          {{
            active.closed || db.readOnly
              ? 'No messages were sent.'
              : 'Send a message about this ticket to get started.'
          }}
        </p>
        <template v-for="(m, i) of messages" :key="m.id">
          <span
            v-if="!i || fmt(m.created) !== fmt(messages[i - 1].created)"
            class="chat-day"
            >{{ onDay(m.created) }}</span
          >
          <div
            :class="[
              'chat-line',
              { outgoing: m.mine || (owner && m.sender !== 'Customer') },
            ]"
          >
            <div class="chat-bubble">
              <b
                v-if="!m.mine && (!i || m.sender !== messages[i - 1].sender)"
                >{{ m.sender === 'Customer' ? active.name : m.sender }}</b
              >
              <a
                v-if="m.photo"
                :href="'/api/chat-photo/' + m.id"
                target="_blank"
                rel="noopener"
                ><img
                  :src="'/api/chat-photo/' + m.id"
                  alt="Ticket evidence"
                  loading="lazy"
                  style="
                    display: block;
                    width: 180px;
                    max-width: 100%;
                    height: 132px;
                    object-fit: cover;
                    border-radius: 10px;
                    margin: 4px 0;
                  "
              /></a>
              <span>{{ m.message }}</span><time
                >{{ clock(m.created) }}
                <Check v-if="m.mine" :size="13" aria-label="Sent"
              /></time>
            </div>
          </div>
        </template>
      </div>
      <button v-if="away" class="chat-bottom" @click="bottom">
        <ArrowDown :size="14" />{{ arrived ? 'New messages' : 'Latest' }}
      </button>
      <div v-if="error" role="alert" class="red chat-hint">{{ error }}</div>
      <div v-if="active.closed || db.readOnly" class="chat-lock">
        <LockKeyhole :size="14" />{{
          db.readOnly
            ? 'Read-only chat'
            : archived
              ? 'Archived chat'
              : 'This ticket is closed.'
        }}
      </div>
      <form v-else class="chat-composer" @submit.prevent="send">
        <button
          v-if="pictures[active.id]"
          type="button"
          class="icon preview-photo"
          :disabled="sending"
          @click="delete pictures[active.id]"
          aria-label="Remove attachment"
        >
          <img :src="pictures[active.id]" alt="" width="32" height="32" /><X
            :size="14"
          />
        </button>
        <label v-else class="icon" title="Attach photo"
          ><Paperclip :size="18" /><input
            type="file"
            class="job-upload"
            aria-label="Attach photo"
            accept="image/jpeg,image/png,image/webp"
            :disabled="sending || preparing"
            @change="attach"
        /></label>
        <div v-if="emojiOpen" class="emoji-tray">
          <button
            type="button"
            v-for="e of emojis"
            :key="e"
            @click="addEmoji(e)"
          >
            {{ e }}
          </button>
        </div>
        <button
          type="button"
          class="icon"
          :aria-expanded="emojiOpen"
          aria-label="Choose emoji"
          @click="emojiOpen = !emojiOpen"
        >
          <X v-if="emojiOpen" :size="21" /><Smile v-else :size="21" />
        </button>
        <textarea
          ref="composer"
          :key="active.id"
          aria-label="Message"
          v-model="draft"
          placeholder="Write a message…"
          rows="1"
          maxlength="1500"
          :readonly="sending"
          @keydown.enter="enter"
          @input="resize"
          @focus="emojiOpen = false"
        />
        <button
          class="chat-send"
          type="submit"
          :disabled="
            (!draft.trim() && !pictures[active.id]) || sending || preparing
          "
          aria-label="Send message"
        >
          <Send :size="18" />
        </button>
      </form>
    </article>
  </section>
</template>
<style scoped>
.chat-shell {
  display: grid;
  grid-template-columns: clamp(295px, 31%, 390px) minmax(0, 1fr);
  height: clamp(440px, calc(100dvh - 182px), 940px);
  min-width: 0;
}
.chat-inbox,
.chat-active {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
}
.chat-tools {
  padding: 18px 16px 11px;
  display: grid;
  gap: 13px;
}
.chat-search,
.chat-filters,
.chat-header,
.chat-composer,
.chat-day,
.chat-lock,
.chat-bottom,
.chat-send,
.chat-face {
  display: flex;
  align-items: center;
}
.chat-search {
  background: var(--soft);
  padding: 11px 14px;
  gap: 10px;
  border-radius: 12px;
  color: var(--dim);
}
.chat-search input {
  width: 100%;
  min-width: 0;
  color: var(--ink);
  border: 0;
  background: transparent;
  outline: none;
}
.chat-search:focus-within,
.chat-composer textarea:focus {
  background: var(--focus);
  caret-color: var(--accent);
}
.chat-filters {
  gap: 5px;
  flex-wrap: wrap;
}
.chat-filters button {
  font-size: 11px !important;
  font-weight: 650;
  padding: 6px 10px;
  border-radius: 20px;
  color: var(--dim);
}
.chat-filters button[aria-pressed='true'] {
  background: var(--focus);
  color: var(--accent);
}
.chat-threads,
.chat-timeline {
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--track) transparent;
  overscroll-behavior: contain;
  flex: 1;
  min-height: 0;
}
.chat-threads {
  padding: 0 9px 12px;
}
.chat-card {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 14px 12px;
  text-align: left;
  border-radius: 13px;
  min-height: 88px;
}
.chat-card:hover {
  background: var(--soft);
}
.chat-card.selected {
  background: var(--hover);
}
.chat-face {
  flex: none;
  width: 41px;
  height: 41px;
  border-radius: 50%;
  justify-content: center;
  font-size: 13px;
  font-weight: 750;
  color: var(--blue);
  background: color-mix(in srgb, var(--blue) 12%, var(--paper));
}
.selected .chat-face,
.chat-header .chat-face {
  background: #243d62;
  color: white;
}
.chat-contact {
  display: grid;
  flex: 1;
  min-width: 0;
  gap: 4px;
  font-size: 14px;
}
.chat-contact > * {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chat-contact small,
.chat-tail time {
  font-size: 10.5px;
  color: var(--dim);
}
.chat-snippet {
  color: var(--dim);
  font-size: 12px;
}
.unseen .chat-snippet {
  color: var(--ink);
  font-weight: 650;
}
.chat-tail {
  align-self: stretch;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10px;
  color: var(--dim);
}
.chat-tail strong {
  font-size: 10px;
  padding: 3px 6px;
  line-height: 1.25;
  border-radius: 20px;
  background: var(--accent);
  color: var(--paper);
}
.chat-header {
  padding: 15px 22px;
  gap: 13px;
}
.chat-active,
.chat-welcome {
  position: relative;
  background: var(--soft);
}
.chat-header,
.chat-composer,
.chat-lock {
  background: var(--paper);
}
.chat-back {
  display: none;
}
.chat-timeline {
  background-image: radial-gradient(
    color-mix(in srgb, var(--chart) 9%, transparent) 1px,
    transparent 1px
  );
  background-size: 19px 19px;
  padding: 10px clamp(15px, 4%, 60px) 24px;
  overflow-anchor: none;
}
.chat-day,
.chat-bottom,
.chat-lock {
  justify-content: center;
  gap: 6px;
  color: var(--dim);
  font-size: 11px !important;
  font-weight: 600;
}
.chat-day,
.chat-bottom {
  background: var(--paper);
  padding: 7px 13px;
  border-radius: 22px;
  width: fit-content;
  margin: 12px auto 16px;
}
.chat-bottom {
  position: absolute;
  right: 14px;
  bottom: 72px;
  box-shadow: 0 3px 16px #0e234022;
}
.chat-line {
  display: flex;
  margin: 5px 0;
}
.chat-line.outgoing {
  justify-content: flex-end;
}
.chat-bubble {
  max-width: min(78%, 540px);
  background: var(--paper);
  padding: 10px 14px 8px;
  border-radius: 14px 14px 14px 3px;
  box-shadow: 0 1px 3px #12345609;
  line-height: 1.65;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.chat-bubble b {
  display: block;
  font-size: 11px;
  font-weight: 750;
  color: var(--blue);
  margin-bottom: 3px;
}
.chat-bubble time {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  float: right;
  margin: 6px 0 0 16px;
  color: var(--dim);
  font-size: 10px;
}
.outgoing .chat-bubble {
  background: #234570;
  color: white;
  border-radius: 14px 14px 3px 14px;
}
.outgoing .chat-bubble :is(time, b) {
  color: #d9e9ff;
}
.chat-composer {
  padding: 14px 17px;
  gap: 10px;
  position: relative;
}
.chat-composer textarea {
  resize: none;
  min-width: 0;
  flex: 1;
  line-height: 1.6;
  padding: 11px 16px;
  background: var(--soft);
  border-radius: 18px;
  color: var(--ink);
  font: inherit;
  border: 0;
  outline: none;
}
.chat-send {
  border-radius: 50%;
  justify-content: center;
  width: 42px;
  height: 42px;
  background: var(--accent);
  color: var(--paper);
}
.chat-send:disabled {
  background: var(--control);
  color: var(--dim);
}
.emoji-tray {
  position: absolute;
  bottom: 70px;
  left: 12px;
  background: var(--paper);
  padding: 12px;
  border-radius: 14px;
  box-shadow: 0 6px 30px #07132722;
  display: grid;
  grid-template-columns: repeat(6, 36px);
}
.emoji-tray button {
  font-size: 20px !important;
  padding: 4px;
}
.chat-lock,
.chat-hint {
  padding: 18px;
  text-align: center;
}
.chat-welcome {
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 8px;
  padding: 25px;
  text-align: center;
}
.chat-welcome,
.chat-hint {
  color: var(--dim);
}
@media (max-width: 760px) {
  .chat-shell {
    height: calc(100dvh - 160px);
    min-height: 330px;
    grid-template-columns: 1fr;
  }
  .chat-shell.has-thread .chat-inbox,
  .chat-welcome {
    display: none;
  }
  .chat-back {
    display: grid;
  }
  .chat-header,
  .chat-composer {
    padding: 12px 10px;
    gap: 6px;
  }
  .chat-header .chat-face {
    width: 32px;
    height: 32px;
  }
  .chat-header .tag {
    max-width: 95px;
    white-space: normal;
    font-size: 10px;
  }
  .chat-bubble {
    max-width: 91%;
  }
}
</style>
