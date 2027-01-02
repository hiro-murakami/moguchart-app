<script setup lang="ts">
import { usePublicCreateActions } from '@/composables/usePublicCreateActions'

const emit = defineEmits<{
  (e: 'navigate-to-top'): void
}>()

const { handleCreateWithGoogle, handleCreateWithEmail, handleTryAsGuest } = usePublicCreateActions(() =>
  emit('navigate-to-top'),
)
</script>

<template>
  <v-menu location="bottom end" :offset="6">
    <template #activator="{ props }">
      <v-btn
        v-bind="props"
        size="small"
        color="white"
        variant="flat"
        rounded="pill"
        prepend-icon="mdi-plus-circle-outline"
        class="mr-2 text-none font-weight-bold public-create-btn"
      >
        <span class="public-create-btn__label-full">MoguChartで作成（無料）</span>
        <span class="public-create-btn__label-short">無料で作成</span>
      </v-btn>
    </template>
    <v-list density="comfortable" min-width="260" rounded="lg" elevation="8">
      <v-list-subheader class="text-caption font-weight-bold">
        自分だけのガントチャートを作成（無料）
      </v-list-subheader>
      <v-list-item
        prepend-icon="mdi-google"
        title="Googleで無料作成"
        subtitle="データを保存・チームで共同編集"
        @click="handleCreateWithGoogle"
      />
      <v-list-item
        prepend-icon="mdi-email-outline"
        title="メールで無料作成"
        subtitle="メールアドレスでアカウント登録"
        @click="handleCreateWithEmail"
      />
      <v-list-item
        prepend-icon="mdi-account-outline"
        title="登録不要・ゲストですぐ試す"
        subtitle="ログインなしですぐに操作を体験"
        @click="handleTryAsGuest"
      />
    </v-list>
  </v-menu>
</template>

<style scoped lang="scss">
.public-create-btn {
  color: rgb(var(--v-theme-moguChartColor)) !important;
}

.public-create-btn__label-short {
  display: none;
}

@media (max-width: 640px) {
  .public-create-btn__label-full {
    display: none;
  }
  .public-create-btn__label-short {
    display: inline;
  }
}
</style>
