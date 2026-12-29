/**
 * plugins/vuetify.ts
 *
 * Framework documentation: https://vuetifyjs.com`
 */

// Styles
import '@mdi/font/css/materialdesignicons.css'
import 'vuetify/styles'

// Composables
import { createVuetify } from 'vuetify'
import { en, ja } from 'vuetify/locale'

// https://vuetifyjs.com/en/introduction/why-vuetify/#feature-guides
export default createVuetify({
  locale: {
    locale: 'ja',
    fallback: 'en',
    messages: { ja, en },
  },
  theme: {
    defaultTheme: 'system',
    themes: {
      light: {
        colors: {
          moguChartColor: '#4a55aa',
        },
      },
      dark: {
        colors: {
          moguChartColor: '#3c4060',
        },
      },
    },
  },
})
