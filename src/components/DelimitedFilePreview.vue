<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { parseDelimitedText, type DelimitedSeparator } from '@/lib/delimitedText'

const props = defineProps<{ source: string; separator: DelimitedSeparator }>()
const ROWS_PER_PAGE = 200
const COLUMNS_PER_PAGE = 40
const table = computed(() => parseDelimitedText(props.source, props.separator))
const rowPage = ref(0)
const columnPage = ref(0)
const scrollHost = ref<HTMLElement | null>(null)
const targetLine = ref<number | null>(null)
const rowStart = computed(() => rowPage.value * ROWS_PER_PAGE)
const columnStart = computed(() => columnPage.value * COLUMNS_PER_PAGE)
const rowEnd = computed(() => Math.min(rowStart.value + ROWS_PER_PAGE, table.value.rows.length))
const columnEnd = computed(() => Math.min(columnStart.value + COLUMNS_PER_PAGE, table.value.columns))
const visibleRows = computed(() => table.value.rows.slice(rowStart.value, rowEnd.value))

watch(table, () => {
  rowPage.value = Math.min(rowPage.value, Math.max(0, Math.ceil(table.value.rows.length / ROWS_PER_PAGE) - 1))
  columnPage.value = Math.min(columnPage.value, Math.max(0, Math.ceil(table.value.columns / COLUMNS_PER_PAGE) - 1))
})
watch(rowPage, () => { if (scrollHost.value) scrollHost.value.scrollTop = 0 })
watch(columnPage, () => { if (scrollHost.value) scrollHost.value.scrollLeft = 0 })

async function scrollToSourceLine(line: number) {
  const { rows } = table.value
  const nextRow = rows.findIndex(row => row.line > line)
  const index = (nextRow === -1 ? rows.length : nextRow) - 1
  if (index < 0) return
  const row = rows[index]
  rowPage.value = Math.floor(index / ROWS_PER_PAGE)
  targetLine.value = row.line
  await nextTick()
  scrollHost.value?.querySelector('[data-target-line="true"]')?.scrollIntoView?.({ block: 'center', inline: 'nearest' })
}

defineExpose({ scrollToSourceLine })
</script>

<template>
  <section class="delimited-preview editor-code-region">
    <div v-if="table.rows.length > ROWS_PER_PAGE || table.columns > COLUMNS_PER_PAGE" class="delimited-pages">
      <template v-if="table.rows.length > ROWS_PER_PAGE">
        <button type="button" :disabled="rowPage === 0" @click="rowPage--">上一页</button>
        <span>{{ rowStart + 1 }}–{{ rowEnd }} / {{ table.rows.length }} 行</span>
        <button type="button" :disabled="rowEnd === table.rows.length" @click="rowPage++">下一页</button>
      </template>
      <template v-if="table.columns > COLUMNS_PER_PAGE">
        <button type="button" :disabled="columnPage === 0" @click="columnPage--">前列</button>
        <span>{{ columnStart + 1 }}–{{ columnEnd }} / {{ table.columns }} 列</span>
        <button type="button" :disabled="columnEnd === table.columns" @click="columnPage++">后列</button>
      </template>
    </div>
    <div ref="scrollHost" class="delimited-scroll markdown-body">
      <table v-if="visibleRows.length" :aria-label="separator === ',' ? 'CSV 表格' : 'TSV 表格'">
        <tbody>
          <tr v-for="row in visibleRows" :key="row.line" :data-target-line="row.line === targetLine">
            <td v-for="column in columnEnd - columnStart" :key="column">{{ row.cells[columnStart + column - 1] }}</td>
          </tr>
        </tbody>
      </table>
      <p v-else>表格为空</p>
    </div>
  </section>
</template>

<style scoped>
.delimited-preview {
  flex-direction: column;
  background: var(--color-bg-primary);
}

.delimited-pages {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  padding: 4px 10px;
  overflow-x: auto;
  white-space: nowrap;
  border-bottom: 1px solid var(--color-border);
  color: var(--color-text-secondary);
  font-size: 12px;
}

.delimited-pages button {
  padding: 4px 7px;
  border: 1px solid var(--color-border);
  border-radius: 3px;
  background: var(--color-bg-secondary);
  color: var(--color-text-primary);
  font: inherit;
}

.delimited-pages button:disabled {
  opacity: 0.4;
}

.delimited-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 10px;
  user-select: text;
}

.delimited-scroll table {
  width: max-content;
  min-width: 100%;
  margin: 0;
}

.delimited-scroll td {
  min-width: 3rem;
  max-width: 32rem;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.delimited-scroll tr[data-target-line="true"] td {
  background: var(--color-bg-hover);
}
</style>
