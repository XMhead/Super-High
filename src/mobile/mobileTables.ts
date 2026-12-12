import type { Directive, InjectionKey } from 'vue'
import { installMobileTableControls } from './mobileTableControls'

export type MobileTable = {
  title: string
  rows: { header: boolean; cells: { text: string; header: boolean; colSpan: number; rowSpan: number }[] }[]
}

export type MobileTableAction = (action: 'copy' | 'expand', table: MobileTable) => void
export const mobileTableActionKey: InjectionKey<MobileTableAction> = Symbol('mobile table action')

export function isMobileTable(value: unknown): value is MobileTable {
  if (!value || typeof value !== 'object' || !('title' in value) || typeof value.title !== 'string'
    || !('rows' in value) || !Array.isArray(value.rows)) return false
  return value.rows.every(row => row && typeof row.header === 'boolean' && Array.isArray(row.cells)
    && row.cells.every((cell: MobileTable['rows'][number]['cells'][number]) => cell && typeof cell.text === 'string'
      && typeof cell.header === 'boolean' && Number.isInteger(cell.colSpan) && cell.colSpan >= 1 && cell.colSpan <= 1000
      && Number.isInteger(cell.rowSpan) && cell.rowSpan >= 0 && cell.rowSpan <= 65534))
}

export const vMobileTables: Directive<HTMLElement, { html: string; action?: MobileTableAction }> = {
  mounted(element, { value }) {
    if (value.action) installMobileTableControls(element, value.action, true)
  },
  updated(element, { value, oldValue }) {
    if (value.action && value.html !== oldValue?.html) installMobileTableControls(element, value.action, true)
  },
}

export function tableToTsv(table: MobileTable): string {
  const rows = table.rows.map(() => [] as string[])
  table.rows.forEach((row, index) => {
    const destination = rows[index]
    let column = 0
    for (const cell of row.cells) {
      while (destination[column] !== undefined) column++
      const height = cell.rowSpan || table.rows.length - index
      for (let offset = 0; offset < height && index + offset < rows.length; offset++) {
        for (let span = 0; span < cell.colSpan; span++) rows[index + offset][column + span] ??= ''
      }
      destination[column++] = /["\t\r\n]/.test(cell.text) ? `"${cell.text.replace(/"/g, '""')}"` : cell.text
    }
  })
  const width = rows.reduce((width, row) => Math.max(width, row.length), 0)
  return rows.map(row => Array.from({ length: width }, (_, index) => row[index] ?? '').join('\t')).join('\n')
}

export async function copyMobileText(text: string) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return
    }
  } catch { /* Some WebViews restrict the browser clipboard API. */ }
  const input = document.createElement('textarea')
  const previous = document.activeElement
  input.value = text
  input.readOnly = true
  input.style.cssText = 'position:fixed;left:0;top:0;opacity:0'
  ;(document.querySelector('dialog[open]') ?? document.body).append(input)
  try {
    input.select()
    if (!document.execCommand('copy')) throw new Error('复制失败，请重试')
  } finally {
    input.remove()
    if (previous instanceof HTMLElement) previous.focus({ preventScroll: true })
  }
}
