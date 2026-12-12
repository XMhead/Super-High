import MEMO_TITLE_RGB from './memoTitlePalette.json'
import type { ThemeTokens } from '@/types'
import type { ITheme } from '@xterm/xterm'
import themeCatalog from './themeCatalog.json'

export interface MonacoThemeDefinition {
  base: 'vs' | 'vs-dark'
  inherit: boolean
  rules: Array<{ token: string; foreground?: string; background?: string; fontStyle?: string }>
  colors: Record<string, string>
}

type CatalogTheme = Omit<ThemeTokens, 'type' | 'effects'> & {
  type: string
  effects?: { gradient: string[] }
}

function isThemeTokens(theme: CatalogTheme): theme is ThemeTokens {
  return (theme.type === 'dark' || theme.type === 'light')
    && (!theme.effects || theme.effects.gradient.length === 3)
}

export const THEMES: Record<string, ThemeTokens> = Object.fromEntries(
  Object.entries<CatalogTheme>(themeCatalog).map(([id, theme]) => {
    if (theme.id !== id || !isThemeTokens(theme)) throw new Error(`Invalid built-in theme: ${id}`)
    return [id, theme]
  }),
)

export const THEME_IDS = Object.keys(THEMES)
export const DEFAULT_THEME_ID = 'dark'
export const defaultTheme = THEMES[DEFAULT_THEME_ID]

// SuperHigh 招牌主题单列一组，并在启动时使用专属启动动画。
export const SIGNATURE_THEME_ID = 'superhigh-vibe'
export type ThemeGroupId = 'superhigh' | 'dark' | 'light'
export const THEME_GROUPS: ReadonlyArray<{ id: ThemeGroupId; label: string }> = [
  { id: 'superhigh', label: 'SuperHigh' },
  { id: 'dark', label: '深色主题' },
  { id: 'light', label: '浅色主题' },
]

export function themeGroupId(theme: ThemeTokens): ThemeGroupId {
  return theme.id === SIGNATURE_THEME_ID ? 'superhigh' : theme.type
}

// 启动画面在设置加载前渲染，记住上次主题以便首帧即用对应外观。
const BOOT_THEME_STORAGE_KEY = 'superhigh-boot-theme'

export function readBootThemeId(): string {
  try { return localStorage.getItem(BOOT_THEME_STORAGE_KEY) || DEFAULT_THEME_ID } catch { return DEFAULT_THEME_ID }
}

export function rememberBootTheme(themeId: string): void {
  try { localStorage.setItem(BOOT_THEME_STORAGE_KEY, themeId) } catch { /* 下次启动回退默认外观。 */ }
}

let customThemes: Record<string, ThemeTokens> = {}

export function getThemeIds(): string[] {
  return [...THEME_IDS, ...Object.keys(customThemes)]
}

function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value.trim())
}

export function normalizeCustomTheme(value: unknown): ThemeTokens | null {
  if (!value || typeof value !== 'object') return null
  const theme = value as ThemeTokens
  if (typeof theme.id !== 'string' || !/^[a-z0-9][a-z0-9-]{1,48}$/i.test(theme.id)) return null
  if (THEME_IDS.includes(theme.id) || typeof theme.name !== 'string' || !theme.name.trim() || !['dark', 'light'].includes(theme.type)) return null
  const groups = theme.colors
  if (!groups || !groups.bg || !groups.text || !groups.accent || typeof groups.border !== 'string' || typeof groups.inputBg !== 'string') return null
  const requiredColors = [groups.bg.primary, groups.bg.secondary, groups.bg.tertiary, groups.bg.hover, groups.text.primary, groups.text.secondary, groups.text.muted, groups.accent.blue, groups.accent.green, groups.accent.yellow, groups.accent.red, groups.accent.purple, groups.border, groups.inputBg]
  if (!requiredColors.every(isHexColor)) return null
  if (!theme.terminal || !Object.keys(defaultTheme.terminal).every(key => isHexColor(Reflect.get(theme.terminal, key)))) return null
  const normalizedColors = Object.fromEntries(Object.entries(groups).map(([key, color]) => [key, typeof color === 'string' ? color.trim() : Object.fromEntries(Object.entries(color).map(([name, value]) => [name, (value as string).trim()]))])) as ThemeTokens['colors']
  const gradient = theme.effects?.gradient
  return {
    id: theme.id.trim(),
    name: theme.name.trim().slice(0, 80),
    type: theme.type,
    colors: normalizedColors,
    terminal: Object.fromEntries(Object.keys(defaultTheme.terminal).map(key => [key, Reflect.get(theme.terminal, key).trim()])) as ThemeTokens['terminal'],
    surfaceOpacity: typeof theme.surfaceOpacity === 'number' ? Math.min(0.95, Math.max(0.35, theme.surfaceOpacity)) : undefined,
    effects: Array.isArray(gradient) && gradient.length === 3 && gradient.every(isHexColor)
      ? { gradient: gradient.map(color => color.trim()) as [string, string, string] }
      : undefined,
  }
}

export function registerCustomThemes(values: unknown[]): ThemeTokens[] {
  const valid = Array.isArray(values)
    ? values.map(normalizeCustomTheme).filter((theme): theme is ThemeTokens => Boolean(theme))
    : []
  customThemes = Object.fromEntries(valid.map(theme => [theme.id, theme]))
  return Object.values(customThemes)
}

export function getTheme(themeId?: string | null): ThemeTokens {
  if (!themeId) return THEMES[DEFAULT_THEME_ID]
  return customThemes[themeId] ?? THEMES[themeId] ?? THEMES[DEFAULT_THEME_ID]
}

export function themeToCssVariables(theme: ThemeTokens): Record<string, string> {
  const surfaceColor = (color: string, alpha = theme.surfaceOpacity) => alpha == null ? color : toRgba(color, alpha)
  const terminalColors = Object.fromEntries(Object.entries(theme.terminal).map(([name, color]) => [`--terminal-ansi-${name}`, color]))
  return {
    '--color-bg-primary': surfaceColor(theme.colors.bg.primary),
    '--color-bg-secondary': surfaceColor(theme.colors.bg.secondary, theme.surfaceOpacity == null ? undefined : Math.min(0.94, theme.surfaceOpacity + 0.12)),
    '--color-bg-secondary-solid': theme.colors.bg.secondary,
    '--color-bg-tertiary': surfaceColor(theme.colors.bg.tertiary, theme.surfaceOpacity == null ? undefined : Math.min(0.96, theme.surfaceOpacity + 0.16)),
    '--color-bg-hover': surfaceColor(theme.colors.bg.hover, theme.surfaceOpacity == null ? undefined : Math.min(0.98, theme.surfaceOpacity + 0.2)),
    '--color-text-primary': theme.colors.text.primary,
    '--color-text-secondary': theme.colors.text.secondary,
    '--color-text-muted': theme.colors.text.muted,
    '--color-accent-blue': theme.colors.accent.blue,
    '--color-accent-green': theme.colors.accent.green,
    '--color-accent-yellow': theme.colors.accent.yellow,
    '--color-accent-red': theme.colors.accent.red,
    '--color-accent-purple': theme.colors.accent.purple,
    '--color-border': theme.colors.border,
    '--color-input-bg': surfaceColor(theme.colors.inputBg, theme.surfaceOpacity == null ? undefined : Math.min(0.94, theme.surfaceOpacity + 0.12)),
    ...terminalColors,
  }
}

// CLI 指令菜单来源标签的主题配色（RGB 通道）。
const SKILL_KIND_RGB = {
  global: { dark: '245, 179, 66', light: '176, 108, 0' },
  project: { dark: '52, 211, 153', light: '4, 133, 88' },
  command: { dark: '192, 132, 252', light: '124, 58, 200' },
} as const

// Codex /resume: Catppuccin Mocha / Latte, in the thread palette scope order.
// Alpha is fully opaque; the stable ID selects a color with 64-bit FNV-1a.
export function memoTitleColor(id: string): string {
  let hash = 0xcbf29ce484222325n
  for (const byte of new TextEncoder().encode(id)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n)
  }
  return `var(--memo-title-${Number(hash % BigInt(MEMO_TITLE_RGB.length))})`
}

function buildSkillMenuVars(type: ThemeTokens['type']): Record<string, string> {
  const vars: Record<string, string> = {}
  for (const [kind, tones] of Object.entries(SKILL_KIND_RGB)) {
    const rgb = tones[type]
    vars[`--skill-kind-${kind}`] = `rgba(${rgb}, 1)`
    vars[`--skill-kind-${kind}-soft`] = `rgba(${rgb}, ${type === 'dark' ? 0.14 : 0.1})`
    vars[`--skill-kind-${kind}-border`] = `rgba(${rgb}, ${type === 'dark' ? 0.46 : 0.36})`
  }
  MEMO_TITLE_RGB.forEach((tones, index) => {
    vars[`--memo-title-${index}`] = `rgba(${tones[type]}, 1)`
  })
  return vars
}

export function buildSurfaceVars(themeId?: string | null): Record<string, string> {
  const theme = getTheme(themeId)
  const shadowBase = theme.type === 'dark' ? '#000000' : theme.colors.text.primary
  const shadowRgb = toRgbTriplet(shadowBase)
  const opacity = theme.surfaceOpacity
  const surface = (color: string) => opacity == null ? color : toRgba(color, opacity)
  const softSurface = (color: string) => opacity == null ? color : toRgba(color, Math.min(0.96, opacity * 0.88))

  return {
    '--surface-app-backdrop': surface(theme.colors.bg.primary),
    '--surface-panel': surface(theme.colors.bg.primary),
    '--surface-panel-strong': surface(theme.colors.bg.secondary),
    '--surface-panel-soft': softSurface(theme.colors.bg.secondary),
    '--surface-overlay': surface(theme.colors.bg.primary),
    '--surface-dialog': surface(theme.colors.bg.primary),
    '--surface-shadow-rgb': shadowRgb,
    '--surface-accent-blue-soft': toRgba(theme.colors.accent.blue, theme.type === 'dark' ? 0.16 : 0.12),
    '--surface-accent-blue-border': toRgba(theme.colors.accent.blue, theme.type === 'dark' ? 0.4 : 0.28),
    '--surface-accent-blue-strong': toRgba(theme.colors.accent.blue, theme.type === 'dark' ? 0.34 : 0.28),
    '--surface-accent-blue-fade': toRgba(theme.colors.accent.blue, theme.type === 'dark' ? 0.18 : 0.16),
    '--surface-accent-purple-soft': toRgba(theme.colors.accent.purple, theme.type === 'dark' ? 0.16 : 0.12),
    '--surface-accent-purple-border': toRgba(theme.colors.accent.purple, theme.type === 'dark' ? 0.42 : 0.28),
    '--surface-success-soft': toRgba(theme.colors.accent.green, theme.type === 'dark' ? 0.14 : 0.1),
    '--surface-success-border': toRgba(theme.colors.accent.green, theme.type === 'dark' ? 0.4 : 0.24),
    '--surface-danger-soft': toRgba(theme.colors.accent.red, theme.type === 'dark' ? 0.14 : 0.1),
    '--surface-danger-border': toRgba(theme.colors.accent.red, theme.type === 'dark' ? 0.4 : 0.24),
    '--surface-card-border': toRgba(theme.colors.border, 0.7),
    '--surface-divider-soft': toRgba(theme.colors.border, 0.58),
    '--surface-divider-muted': toRgba(theme.colors.border, 0.5),
    ...buildSkillMenuVars(theme.type),
  }
}

// Signature themes expose their gradient stops as CSS variables; the decorative rules key off `data-theme-fx`.
const EFFECT_VAR_NAMES = ['--fx-1', '--fx-2', '--fx-3', '--fx-base'] as const

export function buildEffectVars(theme: ThemeTokens): Record<string, string> {
  if (!theme.effects) return {}
  const [first, second, third] = theme.effects.gradient
  return { '--fx-1': first, '--fx-2': second, '--fx-3': third, '--fx-base': theme.colors.bg.secondary }
}

export function buildTerminalTheme(themeId?: string | null): ITheme {
  const theme = getTheme(themeId)
  const background = theme.surfaceOpacity == null ? theme.terminal.background : '#00000000'
  const terminal = {
    ...theme.terminal,
    background,
    scrollbarSliderBackground: theme.colors.text.muted,
    scrollbarSliderHoverBackground: theme.colors.text.secondary,
    scrollbarSliderActiveBackground: theme.colors.text.secondary,
  }
  if (theme.type === 'dark' && theme.effects) {
    const selection = theme.effects.gradient[1]
    return { ...terminal, selectionBackground: toRgba(selection, 0.36), selectionInactiveBackground: toRgba(selection, 0.22) }
  }
  if (theme.type === 'dark') return terminal
  // Some light themes use pastel accents; mix in text color so selection stays visible.
  const foreground = toRgb(theme.terminal.foreground)
  const selection = toRgb(theme.colors.accent.blue)
    .map((channel, index) => Math.round((channel + foreground[index]) / 2)).join(', ')
  return {
    ...terminal,
    selectionBackground: `rgba(${selection}, 0.45)`,
    selectionInactiveBackground: `rgba(${selection}, 0.3)`,
    selectionForeground: theme.terminal.foreground,
  }
}

function syntaxColors(theme: ThemeTokens): NonNullable<ThemeTokens['syntax']> {
  const { accent } = theme.colors
  return theme.syntax ?? { comment: accent.green, string: accent.green, keyword: accent.purple, function: accent.blue, type: accent.blue, number: accent.yellow }
}

/**
 * Monaco YAML tokens use the `.yaml` suffix.
 * Light: classic IDEA-style — navy keys, green comments, near-black string values on white.
 * Dark: same structure — blue keys, green comments, body-text string values.
 */
function buildYamlMonacoTokenRules(theme: ThemeTokens): MonacoThemeDefinition['rules'] {
  const h = (hex: string) => stripHash(hex)
  const c = theme.colors
  const isLight = theme.type === 'light'
  const keyYaml = isLight ? '003366' : h(c.accent.blue)
  const commentYaml = h(syntaxColors(theme).comment)
  const stringYaml = h(c.text.primary)
  const numberYaml = h(syntaxColors(theme).number)
  const keywordYaml = h(syntaxColors(theme).keyword)
  const opYaml = h(c.text.secondary)
  const metaYaml = h(c.accent.yellow)
  const tagYaml = h(c.accent.purple)
  const nsYaml = h(c.accent.blue)

  return [
    { token: 'type.yaml', foreground: keyYaml },
    { token: 'comment.yaml', foreground: commentYaml, fontStyle: 'italic' },
    { token: 'string.yaml', foreground: stringYaml },
    { token: 'string.escape.yaml', foreground: h(c.accent.blue) },
    { token: 'string.invalid.yaml', foreground: h(c.accent.red) },
    { token: 'string.escape.invalid.yaml', foreground: h(c.accent.yellow) },
    { token: 'keyword.yaml', foreground: keywordYaml },
    { token: 'number.yaml', foreground: numberYaml },
    { token: 'number.float.yaml', foreground: numberYaml },
    { token: 'number.hex.yaml', foreground: numberYaml },
    { token: 'number.octal.yaml', foreground: numberYaml },
    { token: 'number.date.yaml', foreground: numberYaml },
    { token: 'number.infinity.yaml', foreground: numberYaml },
    { token: 'number.nan.yaml', foreground: numberYaml },
    { token: 'operators.yaml', foreground: opYaml },
    { token: 'operators.directivesEnd.yaml', foreground: nsYaml },
    { token: 'operators.documentEnd.yaml', foreground: nsYaml },
    { token: 'meta.directive.yaml', foreground: metaYaml },
    { token: 'tag.yaml', foreground: tagYaml },
    { token: 'namespace.yaml', foreground: nsYaml },
    { token: 'delimiter.comma.yaml', foreground: h(c.text.muted) },
    { token: 'delimiter.bracket.yaml', foreground: opYaml },
    { token: 'delimiter.square.yaml', foreground: opYaml },
  ]
}

export function toMonacoThemeDefinition(themeId?: string | null): MonacoThemeDefinition {
  const theme = getTheme(themeId)
  const isLight = theme.type === 'light'
  const isTransparent = theme.surfaceOpacity != null
  const editorBackground = isTransparent ? '00000000' : stripHash(theme.colors.bg.primary)
  const syntax = syntaxColors(theme)
  const stringForeground = stripHash(syntax.string)
  const editorSelectionBackground = toHexWithAlpha(theme.colors.accent.blue, isLight ? 0.18 : 0.22)
  const editorInactiveSelectionBackground = toHexWithAlpha(theme.colors.accent.blue, isLight ? 0.1 : 0.14)
  return {
    base: isLight ? 'vs' : 'vs-dark',
    inherit: true,
    rules: [
      { token: 'comment', foreground: stripHash(syntax.comment), fontStyle: 'italic' },
      { token: 'keyword', foreground: stripHash(syntax.keyword) },
      { token: 'string', foreground: stringForeground },
      { token: 'string.invalid', foreground: stringForeground, background: editorBackground },
      { token: 'string.escape.invalid', foreground: stripHash(theme.colors.accent.yellow), background: editorBackground },
      { token: 'invalid', foreground: stripHash(theme.colors.accent.red), background: editorBackground },
      { token: 'number', foreground: stripHash(syntax.number) },
      { token: 'function', foreground: stripHash(syntax.function) },
      { token: 'type', foreground: stripHash(syntax.type) },
      ...buildYamlMonacoTokenRules(theme),
    ],
    colors: {
      'editor.background': isTransparent ? '#00000000' : theme.colors.bg.primary,
      'editor.foreground': theme.colors.text.primary,
      'editorLineNumber.foreground': theme.colors.text.muted,
      'editorLineNumber.activeForeground': theme.colors.text.secondary,
      'editorCursor.foreground': theme.effects?.gradient[2] ?? theme.colors.accent.blue,
      'editor.selectionBackground': editorSelectionBackground,
      'editor.inactiveSelectionBackground': editorInactiveSelectionBackground,
      'selection.background': editorSelectionBackground,
      'editor.lineHighlightBackground': toHexWithAlpha(theme.colors.bg.hover, isLight ? 0.35 : 0.3),
      'editor.lineHighlightBorder': '#00000000',
      'editor.selectionHighlightBorder': '#00000000',
      'editor.wordHighlightBorder': '#00000000',
      'editor.wordHighlightStrongBorder': '#00000000',
      'editor.findMatchBorder': '#00000000',
      'editor.findMatchHighlightBorder': '#00000000',
      'editor.rangeHighlightBackground': '#00000000',
      'editor.rangeHighlightBorder': '#00000000',
      'editor.selectionHighlightBackground': '#00000000',
      'editor.wordHighlightBackground': '#00000000',
      'editor.wordHighlightStrongBackground': '#00000000',
      'editor.wordHighlightTextBackground': '#00000000',
      'editorBracketMatch.background': '#00000000',
      'editorBracketMatch.border': '#00000000',
      'editorError.foreground': theme.colors.accent.red,
      'editorError.background': '#00000000',
      'editorError.border': '#00000000',
      'editorWarning.foreground': theme.colors.accent.yellow,
      'editorWarning.background': '#00000000',
      'editorWarning.border': '#00000000',
      ...buildMonacoOverviewRulerColors(),
      'focusBorder': theme.colors.accent.blue,
      'editorGutter.background': isTransparent ? '#00000000' : theme.colors.bg.primary,
      ...buildMonacoGuideColors(theme),
      'editorWhitespace.foreground': toHexWithAlpha(theme.colors.text.muted, 0.7),
      'editorWidget.background': theme.colors.bg.secondary,
      'editorWidget.border': theme.colors.border,
      'editorSuggestWidget.background': theme.colors.bg.secondary,
      'editorSuggestWidget.border': theme.colors.border,
      'editorSuggestWidget.selectedBackground': toHexWithAlpha(theme.colors.bg.hover, 0.9),
      'scrollbar.shadow': '#00000000',
      'scrollbarSlider.background': toHexWithAlpha(theme.colors.bg.hover, 0.8),
      'scrollbarSlider.hoverBackground': theme.colors.bg.hover,
      'scrollbarSlider.activeBackground': theme.colors.border,
      'minimapSlider.background': toHexWithAlpha(theme.colors.bg.hover, 0.5),
      'minimapSlider.hoverBackground': toHexWithAlpha(theme.colors.bg.hover, 0.66),
      'minimapSlider.activeBackground': toHexWithAlpha(theme.colors.border, 0.72),
    },
  }
}

function buildMonacoOverviewRulerColors(): Record<string, string> {
  return {
    'editorOverviewRuler.background': '#00000000',
    'editorOverviewRuler.border': '#00000000',
    'editorOverviewRuler.findMatchForeground': '#00000000',
    'editorOverviewRuler.rangeHighlightForeground': '#00000000',
    'editorOverviewRuler.selectionHighlightForeground': '#00000000',
    'editorOverviewRuler.wordHighlightForeground': '#00000000',
    'editorOverviewRuler.wordHighlightStrongForeground': '#00000000',
    'editorOverviewRuler.modifiedForeground': '#00000000',
    'editorOverviewRuler.addedForeground': '#00000000',
    'editorOverviewRuler.deletedForeground': '#00000000',
    'editorOverviewRuler.errorForeground': '#00000000',
    'editorOverviewRuler.warningForeground': '#00000000',
    'editorOverviewRuler.infoForeground': '#00000000',
    'editorOverviewRuler.bracketMatchForeground': '#00000000',
    'editorOverviewRuler.currentContentForeground': '#00000000',
    'editorOverviewRuler.incomingContentForeground': '#00000000',
    'editorOverviewRuler.commonContentForeground': '#00000000',
  }
}

function buildMonacoGuideColors(theme: ThemeTokens): Record<string, string> {
  const guideColor = toHexWithAlpha(theme.colors.border, 0.58)
  const activeGuideColor = toHexWithAlpha(theme.colors.text.muted, 0.78)
  const bracketForeground = theme.colors.text.muted
  const colors: Record<string, string> = {
    'editorBracketHighlight.unexpectedBracket.foreground': theme.colors.accent.red,
  }

  for (let index = 1; index <= 6; index += 1) {
    colors[`editorIndentGuide.background${index}`] = guideColor
    colors[`editorIndentGuide.activeBackground${index}`] = activeGuideColor
    colors[`editorBracketPairGuide.background${index}`] = guideColor
    colors[`editorBracketPairGuide.activeBackground${index}`] = activeGuideColor
    colors[`editorBracketHighlight.foreground${index}`] = bracketForeground
  }

  return colors
}

export function applyTheme(themeInput: ThemeTokens | string): ThemeTokens {
  const theme = typeof themeInput === 'string' ? getTheme(themeInput) : themeInput
  const vars = { ...themeToCssVariables(theme), ...buildSurfaceVars(theme.id), ...buildEffectVars(theme) }
  const root = document.documentElement
  Array.from(root.classList).forEach((className) => {
    if (className.startsWith('theme-')) root.classList.remove(className)
  })
  root.classList.add(`theme-${theme.id}`)
  root.classList.toggle('theme-transparent', theme.surfaceOpacity != null)
  EFFECT_VAR_NAMES.forEach(name => root.style.removeProperty(name))
  Object.entries(vars).forEach(([key, value]) => {
    root.style.setProperty(key, value)
  })
  root.style.colorScheme = theme.type
  root.dataset.themeId = theme.id
  if (theme.effects) {
    root.dataset.themeFx = 'aurora'
    watchWindowActivity()
  } else {
    delete root.dataset.themeFx
  }
  syncWindowBackdrop(theme)
  return theme
}

// Ambient motion only runs while the window is in front; streaming indicators keep animating.
let windowActivityWatched = false

function watchWindowActivity(): void {
  if (windowActivityWatched) return
  windowActivityWatched = true
  const sync = () => {
    document.documentElement.classList.toggle('fx-window-idle', document.hidden || !document.hasFocus())
  }
  window.addEventListener('focus', sync)
  // Focus moving into an embedded preview frame fires blur first; re-check after it settles.
  window.addEventListener('blur', () => window.setTimeout(sync, 0))
  document.addEventListener('visibilitychange', sync)
  sync()
}

// Win11 acrylic ignores the tint and follows the window's light/dark mode, so match it to the theme.
// Browser previews have no native backdrop; paint a solid stand-in under translucent surfaces.
function syncWindowBackdrop(theme: ThemeTokens): void {
  const root = document.documentElement
  const native = '__TAURI_INTERNALS__' in window
  root.style.setProperty('--surface-window-fallback', !native && theme.surfaceOpacity != null ? theme.colors.bg.primary : 'transparent')
  if (!native) return
  void import('@tauri-apps/api/window')
    .then(({ getCurrentWindow }) => getCurrentWindow().setTheme(theme.type))
    .catch(() => { /* Secondary windows without the permission keep the system backdrop. */ })
}

function stripHash(hex: string): string {
  return hex.replace('#', '')
}

function toRgba(hex: string, alpha: number): string {
  const [r, g, b] = toRgb(hex)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

/** Monaco `defineTheme` parses `colors` with `Color.fromHex` only (#RGB / #RGBA / #RRGGBB / #RRGGBBAA). */
function toHexWithAlpha(hex: string, alpha: number): string {
  const [r, g, b] = toRgb(hex)
  const a = Math.round(Math.max(0, Math.min(1, alpha)) * 255)
  const h = (n: number) => n.toString(16).padStart(2, '0')
  return `#${h(r)}${h(g)}${h(b)}${h(a)}`
}

function toRgbTriplet(hex: string): string {
  const [r, g, b] = toRgb(hex)
  return `${r} ${g} ${b}`
}

function toRgb(hex: string): [number, number, number] {
  const normalized = hex.replace('#', '')
  const safe = normalized.length === 3
    ? normalized.split('').map((part) => `${part}${part}`).join('')
    : normalized
  const value = Number.parseInt(safe, 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}
