import { createApp } from 'vue'
import 'vuetify/styles'
import { createVuetify } from 'vuetify'
import {
  VApp,
  VDialog,
  VSelect,
  VTextField,
  VTextarea,
  VBtn,
  VSnackbar,
  VCheckbox,
  VAutocomplete,
} from 'vuetify/components'
import { aliases, mdi } from 'vuetify/iconsets/mdi-svg'
import { id } from 'vuetify/locale'
import App from './App.vue'
import './style.css'
const field = {
  variant: 'outlined',
  density: 'comfortable',
  hideDetails: 'auto',
  rounded: 'lg',
}
const kit = createVuetify({
  components: {
    VApp,
    VDialog,
    VSelect,
    VTextField,
    VTextarea,
    VBtn,
    VSnackbar,
    VCheckbox,
    VAutocomplete,
  },
  icons: { defaultSet: 'mdi', aliases, sets: { mdi } },
  locale: { locale: 'id', messages: { id } },
  defaults: {
    VTextField: field,
    VSelect: field,
    VAutocomplete: field,
    VTextarea: field,
    VBtn: { variant: 'flat', rounded: 'lg' },
  },
  theme: {
    themes: {
      light: { colors: { primary: '#bb430a' } },
      dark: { dark: true, colors: { primary: '#ff975b' } },
    },
  },
})
createApp(App).use(kit).mount('#app')
