<script setup lang="ts">
import { ref } from 'vue'
import { usePublicCreateActions } from '@/composables/usePublicCreateActions'

defineProps<{
  visible: boolean
}>()

const emit = defineEmits<{
  (e: 'navigate-to-top'): void
}>()

const dismissed = ref(false)
const { handleCreateWithGoogle, handleCreateWithEmail, handleTryAsGuest } = usePublicCreateActions(() =>
  emit('navigate-to-top'),
)
</script>

<template>
  <transition name="public-promo-fade">
    <div v-if="visible && !dismissed" class="public-promo-badge" role="complementary" aria-label="MoguChartで作成">
      <v-menu location="top start" :offset="8">
        <template #activator="{ props }">
          <button type="button" class="public-promo-badge__trigger" v-bind="props">
            <img src="/favicon-32x32.png" alt="MoguChart" class="public-promo-badge__icon" width="18" height="18" />
            <span class="public-promo-badge__powered">Powered by <strong>MoguChart</strong></span>
            <span class="public-promo-badge__divider" aria-hidden="true" />
            <span class="public-promo-badge__cta">
              無料で作成
              <v-icon icon="mdi-arrow-right" size="14" class="ml-1" />
            </span>
          </button>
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

      <button
        type="button"
        class="public-promo-badge__close"
        aria-label="閉じる"
        title="非表示にする"
        @click="dismissed = true"
      >
        <v-icon icon="mdi-close" size="14" />
      </button>
    </div>
  </transition>
</template>

<style scoped lang="scss">
.public-promo-badge {
  position: fixed;
  bottom: 14px;
  left: 14px;
  z-index: 90;
  display: inline-flex;
  align-items: center;
  border-radius: 999px;
  background: rgba(var(--v-theme-surface), 0.94);
  backdrop-filter: blur(8px);
  border: 1px solid rgba(var(--v-theme-on-surface), 0.14);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.16);
  padding: 2px 4px 2px 2px;
  max-width: calc(100vw - 28px);
}

.public-promo-badge__trigger {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px 6px 10px;
  border: none;
  background: transparent;
  color: rgb(var(--v-theme-on-surface));
  font-size: 12.5px;
  line-height: 1.2;
  cursor: pointer;
  border-radius: 999px;
  transition: background-color 0.15s ease;

  &:hover {
    background: rgba(var(--v-theme-primary), 0.08);
  }
}

.public-promo-badge__icon {
  display: block;
  border-radius: 4px;
  flex-shrink: 0;
}

.public-promo-badge__powered {
  color: rgba(var(--v-theme-on-surface), 0.78);
  white-space: nowrap;

  strong {
    color: rgb(var(--v-theme-on-surface));
    font-weight: 700;
  }
}

.public-promo-badge__divider {
  width: 1px;
  height: 14px;
  background: rgba(var(--v-theme-on-surface), 0.18);
  flex-shrink: 0;
}

.public-promo-badge__cta {
  display: inline-flex;
  align-items: center;
  color: rgb(var(--v-theme-primary));
  font-weight: 700;
  white-space: nowrap;
}

.public-promo-badge__close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: rgba(var(--v-theme-on-surface), 0.55);
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;

  &:hover {
    background: rgba(var(--v-theme-on-surface), 0.1);
    color: rgb(var(--v-theme-on-surface));
  }
}

.public-promo-fade-enter-active,
.public-promo-fade-leave-active {
  transition:
    opacity 0.2s ease,
    transform 0.2s ease;
}

.public-promo-fade-enter-from,
.public-promo-fade-leave-to {
  opacity: 0;
  transform: translateY(8px);
}

@media (max-width: 600px) {
  .public-promo-badge__powered,
  .public-promo-badge__divider {
    display: none;
  }
}
</style>
