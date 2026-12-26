<script setup lang="ts">
withDefaults(
  defineProps<{
    role?: string
    size?: string | number
    variant?: 'flat' | 'text' | 'elevated' | 'tonal' | 'outlined' | 'plain'
  }>(),
  {
    role: '',
    size: 'small',
    variant: 'tonal',
  },
)

const getRoleColor = (role: string) => {
  switch (role) {
    case 'owner':
      return 'primary'
    case 'editor':
      return 'secondary'
    case 'viewer':
      return 'default'
    case 'snapshot':
      return 'info'
    default:
      return 'default'
  }
}

const getRoleLabel = (role: string) => {
  switch (role) {
    case 'owner':
      return 'オーナー'
    case 'editor':
      return '編集者'
    case 'viewer':
      return '閲覧者'
    case 'snapshot':
      return 'スナップショット'
    default:
      return role
  }
}
</script>

<template>
  <v-chip :color="getRoleColor(role)" :size="size" :variant="variant" class="role-chip">
    {{ getRoleLabel(role) }}
  </v-chip>
</template>

<style scoped>
.role-chip {
  flex-shrink: 0;
  white-space: nowrap;
}
</style>
