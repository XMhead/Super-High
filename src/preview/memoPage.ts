import type { MemoCursor, MemoPage, MemoQuery, MemoRecord } from '@/types'

// In-memory equivalent of the desktop query for the preview and component tests.
export function previewMemoPage(records: MemoRecord[], query: MemoQuery = {}, page: {
  cursor?: MemoCursor, backwards?: boolean, anchorId?: string
} = {}): MemoPage {
  const size = 80
  const pins = new Set(query.order?.pinnedIds)
  const time = (note: MemoCursor) => query.order?.byUpdated ? note.updatedAt ?? note.createdAt : note.createdAt
  const compare = (a: MemoCursor, b: MemoCursor) => Number(pins.has(b.id)) - Number(pins.has(a.id))
    || time(b).localeCompare(time(a)) || b.id.localeCompare(a.id)
  const text = query.text
  const sorted = records.filter(note => (!query.category || note.category === query.category)
    && (!text || [note.title, note.content, note.createdAt].some(value => value.includes(text)))
    && (!query.createdFrom || note.createdAt >= query.createdFrom)
    && (!query.createdBefore || note.createdAt < query.createdBefore)).sort(compare)
  const anchor = sorted.findIndex(note => note.id === page.anchorId)
  const eligible = anchor >= 0 ? sorted.slice(Math.floor(anchor / size) * size)
    : page.cursor ? sorted.filter(note => page.backwards ? compare(note, page.cursor!) < 0 : compare(note, page.cursor!) > 0) : sorted
  const items = page.backwards && anchor < 0 ? eligible.slice(-size) : eligible.slice(0, size)
  const cursor = ({ createdAt, updatedAt, id }: MemoRecord) => ({ createdAt, updatedAt, id })
  return {
    items: items.map(({ content, attachments: _attachments, ...note }) => {
      const index = text ? content.indexOf(text) : -1
      return { ...note, contentPreview: content.slice(0, 1024),
        matchPreview: index < 0 ? null : content.slice(Math.max(0, index - 12), index + text!.length + 116) }
    }),
    previousCursor: items.length && sorted.indexOf(items[0]!) > 0 ? cursor(items[0]!) : null,
    nextCursor: items.length && sorted.indexOf(items[items.length - 1]!) < sorted.length - 1 ? cursor(items[items.length - 1]!) : null,
  }
}
