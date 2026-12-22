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
import App from './App.vue'
import './style.css'
const field = {
  variant: 'solo',
  flat: true,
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
  icons: {
    defaultSet: 'mdi',
    aliases: {
      ...aliases,
      checkboxOff:
        'svg:M6 3H18Q21 3 21 6V18Q21 21 18 21H6Q3 21 3 18V6Q3 3 6 3Z',
    },
    sets: { mdi },
  },
  locale: { locale: 'en' },
  defaults: {
    VTextField: field,
    VSelect: field,
    VAutocomplete: field,
    VTextarea: field,
    VCheckbox: { color: 'primary' },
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
