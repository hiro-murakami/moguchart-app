import { fileURLToPath, URL } from 'node:url'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import vuetify, { transformAssetUrls } from 'vite-plugin-vuetify'
import Unfonts from 'unplugin-fonts/vite'
import Components from 'unplugin-vue-components/vite'
import path from 'node:path'

// https://vitejs.dev/config/
export default defineConfig({
  build: {
    sourcemap: 'hidden',
  },
  css: {
    devSourcemap: true,
    preprocessorOptions: {
      scss: {
        additionalData: `@use "@/styles/_variables.scss" as *;`,
        // @ts-expect-error: Vite 7 types might be missing this property
        api: 'modern-compiler',
      },
    },
  },
  plugins: [
    vue({
      template: {
        transformAssetUrls,
        compilerOptions: {
          isCustomElement: (tag) => tag.startsWith('gantt-'),
        },
      },
    }),
    // https://github.com/vuetifyjs/vuetify-loader/tree/next/packages/vite-plugin
    vuetify({
      autoImport: true,
    }),
    Components(),
    Unfonts({
      google: {
        families: [
          {
            name: 'Roboto',
            styles: '100;300;400;500;700;900',
            defer: false,
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // 以下を追加: functionsへのエイリアス
      '@functions/types': path.resolve(__dirname, '../functions/src/types'),
    },
    extensions: ['.js', '.json', '.jsx', '.mjs', '.ts', '.tsx', '.vue'],
  },
  optimizeDeps: {
    // リンクされたパッケージを事前バンドルから除外する（これで dedupe が効くようになります）
    exclude: ['@mogura/moguchart-core', '@mogura/moguchart-plugin-export', '@mogura/moguchart-plugin-excel', '@mogura/moguchart-vue'],
    // 動的インポートされるプラグイン配下の依存ライブラリを事前バンドル対象にして、初回クリック時の full reload を防止する
    include: [
      '@mogura/moguchart-plugin-excel > exceljs',
      '@mogura/moguchart-plugin-export > html2canvas-pro',
      '@mogura/moguchart-plugin-export > jspdf',
    ],
  },
  server: {
    proxy: {
      '/api': {
        // firebase-debug.log に出力されているエミュレータのURLを指定
        target: 'http://127.0.0.1:5001/firestore-sample-c7300/asia-northeast1/api',
        changeOrigin: true,
      },
      // ローカル開発時のみ Firebase Storage 画像を同一オリジン経由で取得し、
      // 本番バケットの CORS 制限を維持したまま Blob キャッシュと PNG/PDF エクスポートを機能させる
      '/__dev-firebase-storage': {
        target: 'https://firebasestorage.googleapis.com',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/__dev-firebase-storage/, ''),
      },
    },
    fs: {
      // リンクされたパッケージがモノレポ外にある場合のために許可範囲を広げる
      allow: ['..', '../../../'],
    },
  },
})
