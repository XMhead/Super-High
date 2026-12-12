import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export function patchXtermRequestMode(source, version) {
  if (version !== '6.0.0') throw Error(`Review the terminal mode-query patch for xterm ${version}`)
  // Vite's production transform drops this unused local enum declaration but
  // retains its assignment, throwing inside xterm's asynchronous write parser.
  // Its values are already inlined; remove only the redundant initialization.
  const before = 'requestMode(e,i){let r;(P=>(P[P.NOT_RECOGNIZED=0]="NOT_RECOGNIZED",P[P.SET=1]="SET",P[P.RESET=2]="RESET",P[P.PERMANENTLY_SET=3]="PERMANENTLY_SET",P[P.PERMANENTLY_RESET=4]="PERMANENTLY_RESET"))(r||={});let n=this._coreService.decPrivateModes'
  const after = 'requestMode(e,i){let n=this._coreService.decPrivateModes'
  if (source.split(after).length === 2 && !source.includes(before)) return source
  if (source.split(before).length !== 2) throw Error('xterm requestMode changed; review the mode-query patch before building')
  return source.replace(before, after)
}

export function patchTerminalDependencies() {
  for (const name of ['@xterm/xterm', '@wraith-terminal/xterm-base']) {
    const directory = new URL(`../node_modules/${name}/`, import.meta.url)
    const { version } = JSON.parse(readFileSync(new URL('package.json', directory), 'utf8'))
    const filename = fileURLToPath(new URL('lib/xterm.mjs', directory))
    const source = readFileSync(filename, 'utf8')
    const patched = patchXtermRequestMode(source, version)
    if (source !== patched) writeFileSync(filename, patched, 'utf8')
    console.log(`${name} mode-query patch: ${source !== patched ? 'applied' : 'already applied'}`)
  }

  // Wraith 0.6.1 inherits fractional DOM cell widths. Nearest-neighbour atlas
  // sampling at half-pixel origins can duplicate/drop columns in Latin glyphs.
  // Keep GPU pixels, CSS size, FitAddon and selection on the same integer grid.
  const directory = new URL('../node_modules/wraithterm/', import.meta.url)
  const { version } = JSON.parse(readFileSync(new URL('package.json', directory), 'utf8'))
  if (version !== '0.6.1') throw Error(`Review the terminal pixel-grid patch for wraithterm ${version}`)
  const filename = fileURLToPath(new URL('dist/xterm-renderer.js', directory))
  let source = readFileSync(filename, 'utf8').replaceAll('\r\n', '\n')
  const changes = [
    [
      `    get dimensions() {
        return this.fallback.dimensions;
    }`,
      `    pixelDimensions;
    pixelGeometry = '';
    get dimensions() {
        const original = this.fallback.dimensions;
        if (this.fallbackReason())
            return original;
        const dpr = this.core._coreBrowserService.dpr;
        const key = [dpr, this.terminal.cols, this.terminal.rows, original.device.cell.width, original.device.cell.height].join(',');
        if (key !== this.pixelGeometry) {
            const dimensions = structuredClone(original);
            // DOM measurement has small float errors (10.5 can be 10.499992).
            dimensions.device.cell.width = Math.max(1, Math.round(original.device.cell.width + 0.0001));
            dimensions.device.canvas.width = dimensions.device.cell.width * this.terminal.cols;
            dimensions.device.canvas.height = dimensions.device.cell.height * this.terminal.rows;
            dimensions.css.cell.width = dimensions.device.cell.width / dpr;
            dimensions.css.cell.height = dimensions.device.cell.height / dpr;
            dimensions.css.canvas.width = dimensions.device.canvas.width / dpr;
            dimensions.css.canvas.height = dimensions.device.canvas.height / dpr;
            this.pixelDimensions = dimensions;
            this.pixelGeometry = key;
        }
        return this.pixelDimensions;
    }`,
    ],
    [
      `        this.canvas.style.display = gpu ? 'block' : 'none';`,
      `        this.canvas.style.display = gpu ? 'block' : 'none';
        const dimensions = this.dimensions;
        this.core.screenElement.style.width = dimensions.css.canvas.width + 'px';
        this.core.screenElement.style.height = dimensions.css.canvas.height + 'px';`,
    ],
  ]
  let changed = false
  for (const [before, after] of changes) {
    if (source.includes(after)) continue
    if (source.split(before).length !== 2) throw Error('Wraith renderer changed; review the pixel-grid patch before building')
    source = source.replace(before, after)
    changed = true
  }
  if (changed) writeFileSync(filename, source, 'utf8')
  console.log(`Wraith terminal pixel-grid patch: ${changed ? 'applied' : 'already applied'}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) patchTerminalDependencies()
