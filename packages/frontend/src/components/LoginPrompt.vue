<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useUserStore } from '@/stores/useUserStore'
import { useAlert } from '@/composables/useAlert'
import AuthForm from '@/components/AuthForm.vue'

const userStore = useUserStore()
const alert = useAlert()
const route = useRoute()

const continueUrl = computed(() => {
  return route.params.id ? window.location.href : window.location.origin
})

const handleSignInAnonymously = async () => {
  userStore.setSuppressProjectList(true)
  await userStore.signInAnonymously()
  await alert({
    title: 'ゲストユーザーとしてログインしました',
    message: 'ゲストユーザーで作成したデータは、およそ24時間後に自動削除されます。',
  })
  userStore.setSuppressProjectList(false)
}
</script>

<template>
  <v-container class="fill-height">
    <v-row align="center" justify="center" style="min-height: calc(100dvh - var(--app-bar-height, 54px) - 32px)">
      <v-col cols="12" sm="8" md="5" lg="4">
        <v-card class="elevation-12 mx-auto" max-width="460">
          <v-toolbar color="primary" dark>
            <v-toolbar-title>ログイン</v-toolbar-title>
          </v-toolbar>

          <v-card-text class="pa-6 pb-4">
            <AuthForm :continue-url="continueUrl" />
          </v-card-text>

          <v-divider />

          <v-card-actions class="flex-column align-center pa-4">
            <v-btn
              block
              class="text-none"
              color="grey-darken-1"
              variant="outlined"
              prepend-icon="mdi-account-outline"
              @click="handleSignInAnonymously"
            >
              ゲストとしてログインする
            </v-btn>
          </v-card-actions>
        </v-card>
      </v-col>
    </v-row>
  </v-container>
</template>
