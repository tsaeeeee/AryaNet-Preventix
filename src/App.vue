<script setup>
import {
  defineAsyncComponent,
  ref,
  computed,
  watch,
  onMounted,
  onUnmounted,
} from 'vue'
import { useTheme } from 'vuetify'
import {
  Menu,
  X,
  Moon,
  Sun,
  LogOut,
  Plus,
  ChevronLeft,
  ChevronRight,
  CalendarDays,
  RotateCw,
  PanelLeft,
  ArrowRight,
  Eye,
  EyeOff,
} from '@lucide/vue'
import { pages } from './views.js'
import { api, initials, month, labelFor } from './format.js'
import { notifyChat } from './alerts.js'
const Workflow = defineAsyncComponent(() => import('./Workflow.vue'))
const SystemPanel = defineAsyncComponent(() => import('./SystemPanel.vue'))
const alerts = ref(false)
async function toggleAlerts() {
  const id = db.value.me.id
  if (!alerts.value && (await Notification.requestPermission()) !== 'granted') {
    toast.value = 'Allow notifications in your browser settings.'
    return
  }
  alerts.value = !alerts.value
  localStorage.setItem('alerts-' + id, alerts.value ? 'on' : 'off')
}
const supportsAlerts = !!window.Notification && window.isSecureContext
import Overview from './Overview.vue'
import Editor from './Editor.vue'
import Records from './Records.vue'
import MapPanel from './MapPanel.vue'
import Referral from './Referral.vue'
const Chat = defineAsyncComponent(() => import('./Chat.vue'))
const Telemetry = defineAsyncComponent(() => import('./Telemetry.vue'))
const chatTicket = ref(null),
  chartChoice = ref(null),
  refreshKey = ref(0),
  unread = ref(0)
const code = location.hash.match(/^#apply=([a-f0-9]{40})$/)?.[1]
const refer = computed(
  () => location.origin + location.pathname + '#apply=' + db.value?.referral,
)
async function createLink() {
  if (
    db.value.referral &&
    !confirm('Replace your current link? The old link will stop working.')
  )
    return
  busy.value = true
  try {
    await api('referral', {})
    await reload()
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}
const theme = useTheme()
const challenge = ref(null)
const staffMfa = ref(false),
  otp = ref('')
const db = ref(null),
  page = ref(''),
  editor = ref(null),
  busy = ref(true),
  error = ref(''),
  email = ref(''),
  password = ref(''),
  shown = ref(false)
const toast = ref(''),
  menu = ref(false),
  compact = ref(false),
  dark = ref(localStorage.getItem('night') === 'true')
const links = computed(() =>
  db.value
    ? pages.filter(
        (item) =>
          item[3].includes(db.value.me.role) &&
          (item[0] !== 'Payroll' || db.value.payroll) &&
          (item[0] !== 'Attendance' || db.value.attendance),
      )
    : [],
)
const current = computed(
  () => links.value.find((item) => item[0] === page.value) || links.value[0],
)
const byMonth = computed(() =>
  [
    'Dashboard',
    'Applications',
    'Invoices',
    'Cash',
    'Reports',
    'Bills',
    'Petty',
    'Payroll',
    'Statements',
    'Performance',
    'Field',
    'Attendance',
  ].includes(page.value),
)
watch(
  dark,
  (v) => {
    theme.change(v ? 'dark' : 'light')
    localStorage.setItem('night', String(v))
  },
  { immediate: true },
)
function go(p) {
  chatTicket.value = null
  chartChoice.value = null
  if (p === 'Chat') unread.value = 0
  page.value = links.value.find((x) => x[0] === p)?.[0] || links.value[0][0]
  menu.value = false
  editor.value = null
  window.scrollTo(0, 0)
  document.title = current.value[1] + ' | AryaNet Preventix'
}
async function reload(period = db.value?.period, quiet = false) {
  if (!quiet) busy.value = true
  error.value = ''
  try {
    const previous = db.value?.me.id
    db.value = await api('state' + (period ? '?period=' + period : ''))
    if (previous !== db.value.me.id) {
      unread.value = 0
      alerts.value =
        localStorage.getItem('alerts-' + db.value.me.id) === 'on' &&
        window.Notification?.permission === 'granted'
      checkUnread()
    }
    refreshKey.value++
    if (
      previous !== db.value.me.id ||
      !links.value.some((x) => x[0] === page.value)
    )
      go(db.value.me.role === 'Owner' ? 'Dashboard' : links.value[0][0])
  } catch (e) {
    if (e.code === 401) {
      db.value = null
      page.value = ''
      editor.value = null
    }
    if (!quiet || e.code !== 401) error.value = e.message
  } finally {
    busy.value = false
  }
}
function shift(n) {
  const [y, m] = db.value.period.split('-').map(Number)
  reload(new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7))
}
function resetChallenge() {
  challenge.value = null
  otp.value = ''
  error.value = ''
}
async function login() {
  if (busy.value) return
  error.value = ''
  busy.value = true
  try {
    const result = await api('login', {
      challenge: challenge.value?.challenge,
      email: email.value.trim(),
      password: password.value,
      otp: otp.value,
    })
    if (result.challenge) {
      challenge.value = result
      otp.value = ''
      return
    }
    challenge.value = null
    password.value = ''
    otp.value = ''
    await reload()
  } catch (e) {
    otp.value = ''
    error.value = e.message
  } finally {
    busy.value = false
  }
}
async function logout() {
  try {
    await api('logout', {})
  } catch (e) {
    if (e.code !== 401) {
      error.value = e.message
      return
    }
  }
  editor.value = null
  page.value = ''
  db.value = null
  password.value = ''
  email.value = ''
  menu.value = false
  error.value = ''
  toast.value = ''
  document.title = 'AryaNet Preventix'
}
function open(kind, item) {
  if (kind === 'chat') {
    go('Chat')
    chatTicket.value = item.id
    return
  }
  if (kind === 'trend') {
    chartChoice.value = {
      target: page.value === 'Router' ? item.name : item.customer,
    }
    window.scrollTo({ top: 0, behavior: 'smooth' })
    return
  }
  if (
    db.value.readOnly &&
    ['toggle', 'retire', 'payout', 'payment', 'followup', 'simulate'].includes(
      kind,
    )
  )
    return
  editor.value = { kind, item }
}
async function saved(result, k) {
  const invoice = editor.value?.item?.id
  editor.value = null
  const period = [
    'cash',
    'payout',
    'customer',
    'cycle',
    'report',
    'field',
  ].includes(k)
    ? db.value.day.slice(0, 7)
    : db.value.period
  await reload(period)
  if (!db.value) return
  if (k === 'observation' && result.chart) chartChoice.value = result.chart
  if (page.value === 'Chat' && ['complaint', 'newTicket'].includes(k))
    chatTicket.value = result.id
  if (k === 'invoice' && result.url)
    open(
      'invoice',
      db.value.invoices.find((i) => i.id === invoice),
    )
  toast.value =
    result.id?.toString().startsWith('APP-') && k === 'customer'
      ? 'Submitted for coverage review · ' + result.id
      : k === 'cycle'
        ? result.count +
          (result.count === 1 ? ' new invoice issued' : ' new invoices issued')
        : result.status === 'unpaid'
          ? 'Payment not yet verified'
          : result.invoice
            ? 'Customer saved · ' + result.invoice
            : 'Saved' + (result.id ? ' · ' + result.id : '')
}
let automatic,
  chatTimer,
  checking = false
async function checkUnread() {
  const user = db.value?.me
  if (
    checking ||
    !user ||
    db.value.readOnly ||
    !['Admin', 'NOCC', 'Customer'].includes(user.role) ||
    (page.value === 'Chat' && !document.hidden)
  )
    return
  checking = true
  try {
    const r = await api('chats/unread')
    if (
      user.id === db.value?.me.id &&
      (page.value !== 'Chat' || document.hidden)
    ) {
      unread.value = r.count
      await notifyChat(user.id, r, (click) => {
        if (user.id !== db.value?.me.id) return
        if (click) go('Chat')
        else if (!document.hidden)
          toast.value = 'New ticket message · Open Chat'
      })
    }
  } catch (e) {
    if (e.code === 401 && user.id === db.value?.me.id) reload()
  } finally {
    checking = false
  }
}
onMounted(() => {
  if (code) return
  api('auth-info')
    .then((info) => {
      staffMfa.value = info.staffMfa
    })
    .catch(() => {
      staffMfa.value = true
    })
  reload(undefined, true)
  chatTimer = setInterval(checkUnread, 20000)
  automatic = setInterval(() => {
    if (
      !document.hidden &&
      db.value &&
      !busy.value &&
      !editor.value &&
      ['Monitor', 'Router', 'Tickets', 'Assignments', 'MyTickets'].includes(
        page.value,
      )
    )
      reload()
  }, 60000)
})
onUnmounted(() => {
  clearInterval(automatic)
  clearInterval(chatTimer)
})
</script>
<template>
  <v-app :class="['preventix', { night: dark, tight: compact }]">
    <Referral v-if="code" :code="code" />
    <div v-else-if="!db" class="login">
      <aside class="cover">
        <svg viewBox="0 0 700 540" aria-hidden="true" fill="none">
          <defs>
            <linearGradient id="fiber" x2="0" y2="1">
              <stop stop-color="#ffbc75" />
              <stop offset="1" stop-color="#ff6723" stop-opacity=".24" />
            </linearGradient>
          </defs>
          <g stroke="url(#fiber)" stroke-width="1.4">
            <path
              v-for="n in 44"
              :key="n"
              :d="
                'M-40 ' +
                (360 + n * 3) +
                ' C180 ' +
                (352 - n * 5) +
                ' 165 ' +
                (490 + n * 5) +
                ' 350 ' +
                (260 + n * 3) +
                ' S530 ' +
                (50 + n * 6) +
                ' 750 ' +
                (80 + n * 5)
              "
            />
          </g>
          <g fill="#ffad6e" stroke="#ff955455" stroke-width="16">
            <circle cx="350" cy="263" r="5" />
            <circle cx="500" cy="116" r="4" />
            <circle cx="127" cy="339" r="5" />
          </g>
        </svg>
        <div class="cover-copy">
          <small>ARYANET &nbsp; / &nbsp; OPERATIONS</small>
          <h1>One workspace<br />for every connection.</h1>
        </div>
      </aside>
      <div class="sign">
        <form @submit.prevent="login">
          <img
            class="sign-logo"
            src="/aryanet.png"
            width="864"
            height="356"
            alt="AryaNet"
          />
          <h1>Sign in to Preventix</h1>
          <p class="muted">Use your AryaNet account to sign in.</p>
          <v-text-field
            v-model="email"
            type="email"
            autocomplete="username"
            :readonly="!!challenge"
            label="Email address"
            required
          />
          <div class="password">
            <v-text-field
              v-model="password"
              :type="shown ? 'text' : 'password'"
              autocomplete="current-password"
              :readonly="!!challenge"
              label="Password"
              required
            />
            <button
              class="icon"
              type="button"
              :aria-label="shown ? 'Hide password' : 'Show password'"
              @click="shown = !shown"
            >
              <EyeOff v-if="shown" :size="17" /><Eye v-else :size="17" />
            </button>
          </div>
          <v-text-field
            v-if="staffMfa || challenge"
            :label="
              challenge
                ? 'WhatsApp verification code'
                : 'Staff authentication code'
            "
            autocomplete="one-time-code"
            inputmode="numeric"
            maxlength="6"
            v-model="otp"
          />
          <p class="note" v-if="challenge">
            {{
              challenge.simulation
                ? 'Demo only · No WhatsApp sent. Use ' + challenge.simulation
                : 'Enter the six-digit code sent to your registered WhatsApp number.'
            }}
            Valid for five minutes.
          </p>
          <button
            type="button"
            class="text-link"
            v-if="challenge"
            @click="resetChallenge"
          >
            Back to sign-in or request a new code
          </button>
          <small v-else-if="staffMfa"
            >Customers can leave this field blank.</small
          >
          <p v-if="error" class="red" role="alert">{{ error }}</p>
          <v-btn type="submit" color="primary" block height="46" :loading="busy"
            >{{ challenge ? 'Verify code' : 'Sign in' }} <ArrowRight :size="17"
          /></v-btn>
        </form>
      </div>
    </div>
    <template v-else>
      <div v-if="menu" class="shade" @click="menu = false"></div>
      <aside :class="['sidebar', { show: menu }]">
        <div class="brand">
          <img src="/aryanet.png" width="864" height="356" alt="AryaNet" />
          <div>Preventix</div>
          <button
            class="icon mobile"
            aria-label="Close menu"
            @click="menu = false"
          >
            <X :size="18" />
          </button>
        </div>
        <nav>
          <template v-for="(item, i) in links" :key="item[0]">
            <small v-if="!i || item[4] !== links[i - 1][4]">{{
              item[4]
            }}</small>
            <button
              :class="{ active: page === item[0] }"
              :title="item[1]"
              :aria-label="item[1]"
              @click="go(item[0])"
            >
              <component :is="item[2]" :size="18" /><span>{{ item[1] }}</span
              ><em v-if="item[0] === 'Chat' && unread">{{ unread }}</em
              ><em
                v-else-if="
                  ['Tickets', 'Assignments', 'MyTickets'].includes(item[0]) &&
                  db.tickets.some((t) => !t.closed)
                "
                >{{ db.tickets.filter((t) => !t.closed).length }}</em
              >
            </button>
          </template>
        </nav>
        <div class="profile row">
          <span class="avatar">{{ initials(db.me.name) }}</span>
          <div>
            {{ db.me.name }}<small>{{ labelFor(db.me.role) }}</small>
          </div>
          <button
            class="icon"
            title="Sign out"
            aria-label="Sign out"
            @click="logout"
          >
            <LogOut :size="17" />
          </button>
        </div>
      </aside>
      <main>
        <div class="top row">
          <button
            class="icon desktop"
            @click="compact = !compact"
            aria-label="Toggle sidebar"
          >
            <PanelLeft :size="18" />
          </button>
          <button class="icon mobile" @click="menu = true" aria-label="Menu">
            <Menu :size="20" />
          </button>
          <span class="path">AryaNet</span
          ><ChevronRight class="path" :size="14" /><b>Preventix</b>
          <div class="right-tools row">
            <span v-if="db.demo" class="sandbox">Demo data</span>
            <button
              class="icon"
              title="Refresh"
              aria-label="Refresh"
              :disabled="busy"
              @click="reload()"
            >
              <RotateCw :class="{ spin: busy }" :size="17" />
            </button>
            <button
              class="icon"
              title="Toggle theme"
              aria-label="Toggle theme"
              @click="dark = !dark"
            >
              <Sun v-if="dark" :size="19" /><Moon v-else :size="18" />
            </button>
          </div>
        </div>
        <div class="page">
          <p v-if="db.me.role === 'Owner' && page !== 'Chat'" class="note">
            Read-only · All service areas
          </p>
          <p v-else-if="db.readOnly && page !== 'Chat'" class="note">
            Read-only preview · Editing and automatic billing are disabled.
          </p>
          <div class="row space heading wrap">
            <h1>{{ current[1] }}</h1>
            <div class="row wrap">
              <div v-if="byMonth" class="month row">
                <button
                  class="icon"
                  aria-label="Previous month"
                  :disabled="busy || db.period === '2000-01'"
                  @click="shift(-1)"
                >
                  <ChevronLeft :size="15" />
                </button>
                <button
                  class="row month-label"
                  title="Back to this month"
                  @click="reload(db.day.slice(0, 7))"
                  :disabled="busy"
                >
                  <CalendarDays :size="15" />{{ month(db.period) }}
                </button>
                <button
                  class="icon"
                  aria-label="Next month"
                  @click="shift(1)"
                  :disabled="busy || db.period >= db.day.slice(0, 7)"
                >
                  <ChevronRight :size="15" />
                </button>
              </div>
              <v-btn
                v-if="
                  page === 'Field' && db.me.role === 'Teknisi' && !db.readOnly
                "
                color="primary"
                @click="open('field')"
                ><Plus :size="16" />New field report</v-btn
              >
              <v-btn
                v-if="page === 'Map' && db.me.role === 'NOCC' && !db.readOnly"
                color="primary"
                @click="open('network')"
                >Import snapshot</v-btn
              >
              <button
                class="text-link"
                v-if="supportsAlerts && page === 'Chat' && !db.readOnly"
                @click="toggleAlerts"
              >
                {{ alerts ? 'Disable alerts' : 'Enable alerts' }}
              </button>
              <v-btn
                v-if="page === 'Chat' && !db.readOnly"
                color="primary"
                @click="
                  open(db.me.role === 'Customer' ? 'complaint' : 'newTicket')
                "
                ><Plus :size="16" />New ticket</v-btn
              >
              <v-btn
                v-if="
                  current[5] &&
                  !db.readOnly &&
                  (page !== 'Monitor' || db.me.role === 'NOCC')
                "
                color="primary"
                :disabled="busy"
                @click="open(current[6])"
                ><Plus :size="16" />{{ current[5] }}</v-btn
              >
            </div>
          </div>
          <p v-if="error" class="red" role="alert">{{ error }}</p>
          <section
            v-if="page === 'Applications' && !db.readOnly"
            class="panel extras row wrap"
          >
            <div class="grow">
              <b>Refer a customer</b
              ><small>{{
                db.referral
                  ? 'Share your coverage request form.'
                  : 'Create a link to track applications from referrals.'
              }}</small>
            </div>
            <button
              class="secondary-action"
              :disabled="busy"
              @click="createLink"
            >
              {{ db.referral ? 'Replace link' : 'Create link' }}
            </button>
            <a
              class="share"
              v-if="db.referral"
              rel="noreferrer noopener"
              target="_blank"
              :href="
                'https://wa.me/?text=' +
                encodeURIComponent(
                  'Check AryaNet coverage and request installation here · ' +
                    refer,
                )
              "
              >Share via WhatsApp</a
            >
            <input
              v-if="db.referral"
              aria-label="Referral link"
              class="referral"
              readonly
              :value="refer"
              @click="$event.target.select()"
            />
          </section>
          <MapPanel v-if="page === 'Map'" :assets="db.assets" />
          <Telemetry
            v-if="page === 'Monitor' || page === 'Router'"
            :key="page"
            :db="db"
            :router="page === 'Router'"
            :choice="chartChoice"
            :refresh-key="refreshKey"
            @expired="reload()"
          />
          <Workflow
            v-if="['Statements', 'Cash', 'Payroll', 'Monitor'].includes(page)"
            :key="db.me.id + page + db.period"
            :db="db"
            :page="page"
            @refresh="reload()"
          />
          <SystemPanel v-if="page === 'System'" :db="db" :key="refreshKey" />
          <Chat
            v-else-if="page === 'Chat'"
            :key="db.me.id"
            :db="db"
            :ticket="chatTicket"
            :refresh-key="refreshKey"
            @unread="unread = $event"
            @expired="reload()"
          />
          <Overview
            v-else-if="page === 'Dashboard'"
            :db="db"
            @go="go"
            @open="open"
          />
          <Records v-else :key="page" :db="db" :page="page" @open="open" />
        </div>
      </main>
      <Editor
        v-if="editor"
        :key="editor.kind"
        v-bind="editor"
        :db="db"
        @open="open"
        @saved="saved"
        @close="editor = null"
      />
      <v-snackbar
        :model-value="!!toast"
        @update:model-value="toast = ''"
        :timeout="2700"
        >{{ toast }}</v-snackbar
      >
    </template>
  </v-app>
</template>
