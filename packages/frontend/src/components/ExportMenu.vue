<script setup lang="ts">
defineProps<{
  buttonClass?: string
}>()

defineEmits<{
  exportCsv: []
  exportExcel: []
  exportGoogleSheets: []
  exportZip: []
  exportPng: []
  exportPdf: []
  exportPdfMultiPage: []
}>()
</script>

<template>
  <v-menu location="bottom end">
    <template #activator="{ props: exportMenuProps }">
      <TooltipBtn
        v-bind="exportMenuProps"
        icon="mdi-file-export-outline"
        variant="text"
        density="comfortable"
        :class="buttonClass"
        tooltip="エクスポート"
      />
    </template>
    <v-list density="compact">
      <v-list-item prepend-icon="mdi-file-delimited-outline" @click="$emit('exportCsv')">
        <v-list-item-title>CSV でエクスポート</v-list-item-title>
      </v-list-item>
      <v-list-item prepend-icon="mdi-file-excel-outline" @click="$emit('exportExcel')">
        <v-list-item-title>Excel でエクスポート</v-list-item-title>
      </v-list-item>
      <v-list-item prepend-icon="mdi-google-spreadsheet" @click="$emit('exportGoogleSheets')">
        <v-list-item-title>Google スプレッドシートでエクスポート</v-list-item-title>
      </v-list-item>
      <v-list-item prepend-icon="mdi-folder-zip-outline" @click="$emit('exportZip')">
        <v-list-item-title>ZIP でエクスポート</v-list-item-title>
      </v-list-item>
      <v-divider />
      <v-list-item prepend-icon="mdi-image-outline" @click="$emit('exportPng')">
        <v-list-item-title>PNG でエクスポート</v-list-item-title>
      </v-list-item>
      <v-list-item prepend-icon="mdi-file-pdf-box" @click="$emit('exportPdf')">
        <v-list-item-title>PDF でエクスポート（1ページ）</v-list-item-title>
      </v-list-item>
      <v-list-item prepend-icon="mdi-file-document-multiple-outline" @click="$emit('exportPdfMultiPage')">
        <v-list-item-title>PDF でエクスポート（A4 複数ページ）</v-list-item-title>
      </v-list-item>
    </v-list>
  </v-menu>
</template>
