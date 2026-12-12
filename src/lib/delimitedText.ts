export type DelimitedSeparator = ',' | '\t'

export function parseDelimitedText(source: string, separator: DelimitedSeparator) {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const quoted = separator === ',' ? /"([^"]*(?:""[^"]*)*)"(?=[,\n]|$)/y : /"([^"]*(?:""[^"]*)*)"(?=[\t\n]|$)/y
  const unquoted = separator === ',' ? /[^,\n]*/y : /[^\t\n]*/y
  const rows: { line: number; cells: string[] }[] = []
  let columns = 0
  let line = 1
  let cursor = 0

  while (cursor < text.length) {
    const row = { line, cells: [] as string[] }
    let terminator: string | undefined
    do {
      // Decode quoting only when the entire field is quoted. Keep stray quotes visible.
      quoted.lastIndex = cursor
      const match = text[cursor] === '"' ? quoted.exec(text) : null
      if (match) {
        const cell = match[1].replace(/""/g, '"')
        row.cells.push(cell)
        line += cell.split('\n').length - 1
        cursor = quoted.lastIndex
      } else {
        unquoted.lastIndex = cursor
        row.cells.push(unquoted.exec(text)![0])
        cursor = unquoted.lastIndex
      }
      terminator = text[cursor++]
    } while (terminator === separator)
    rows.push(row)
    columns = Math.max(columns, row.cells.length)
    line++
  }
  return { rows, columns }
}
