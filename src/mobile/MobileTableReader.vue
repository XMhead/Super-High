<script setup lang="ts">
import { computed, onBeforeUnmount, provide, ref } from 'vue'
import { copyMobileText, mobileTableActionKey, tableToTsv, type MobileTable, type MobileTableAction } from './mobileTables'

const dialog = ref<HTMLDialogElement | null>(null)
const table = ref<MobileTable | null>(null)
const status = ref('')
let timer: ReturnType<typeof setTimeout> | undefined
const groups = computed(() => {
  const groups: { header: boolean; rows: MobileTable['rows'] }[] = []
  for (const row of table.value?.rows ?? []) {
    if (groups.at(-1)?.header !== row.header) groups.push({ header: row.header, rows: [] })
    groups.at(-1)!.rows.push(row)
  }
  return groups
})

const act: MobileTableAction = async (action, value) => {
  if (action === 'expand') {
    table.value = value
    dialog.value?.showModal()
    return
  }
  clearTimeout(timer)
  try {
    await copyMobileText(tableToTsv(value))
    status.value = '已复制表格'
  } catch { status.value = '复制失败，请重试' }
  timer = setTimeout(() => { status.value = '' }, 1800)
}
provide(mobileTableActionKey, act)
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <slot />
  <dialog ref="dialog" class="mobile-table-dialog" aria-label="全屏表格" @close="table = null">
    <template v-if="table">
      <header class="mobile-table-toolbar">
        <button type="button" class="mobile-table-button" autofocus @click="dialog?.close()">返回</button>
        <strong class="mobile-table-title">{{ table.title }}</strong>
        <button type="button" class="mobile-table-button" aria-label="复制表格" @click="act('copy', table)">复制</button>
      </header>
      <div class="mobile-table-reader-scroll markdown-body" tabindex="0">
        <table>
          <component :is="group.header ? 'thead' : 'tbody'" v-for="(group, index) in groups" :key="index">
            <tr v-for="(row, rowIndex) in group.rows" :key="rowIndex">
              <component :is="cell.header ? 'th' : 'td'" v-for="(cell, column) in row.cells" :key="column" :colspan="cell.colSpan" :rowspan="cell.rowSpan">{{ cell.text }}</component>
            </tr>
          </component>
        </table>
      </div>
      <output v-if="status" class="mobile-table-status">{{ status }}</output>
    </template>
  </dialog>
  <output v-if="status && !table" class="mobile-table-status">{{ status }}</output>
</template>
