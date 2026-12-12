import type { TerminalProviderKind } from '@/types'

export type CliProviderKind = Exclude<TerminalProviderKind, 'local'>

export interface CliProviderOption {
  id: CliProviderKind
  name: string
  shortName: string
  command: string
  terminalOnly?: boolean
}

export const CLI_PROVIDER_OPTIONS: CliProviderOption[] = [
  { id: 'claude', name: 'Claude Code', shortName: 'Claude', command: 'claude' },
  { id: 'codex', name: 'Codex', shortName: 'Codex', command: 'codex' },
  { id: 'kimi', name: 'Kimi Code', shortName: 'Kimi', command: 'kimi' },
  { id: 'grok', name: 'Grok Build', shortName: 'Grok', command: 'grok' },
  { id: 'gemini', name: 'Gemini', shortName: 'Gemini', command: 'gemini' },
  { id: 'opencode', name: 'OpenCode', shortName: 'OpenCode', command: 'opencode' },
  { id: 'codebuddy', name: 'CodeBuddy Code', shortName: 'CodeBuddy', command: 'codebuddy' },
  { id: 'openclaw', name: 'OpenClaw', shortName: 'OpenClaw', command: 'openclaw', terminalOnly: true },
  { id: 'hermes', name: 'Hermes Agent', shortName: 'Hermes', command: 'hermes', terminalOnly: true },
  { id: 'pi', name: 'Pi', shortName: 'Pi', command: 'pi', terminalOnly: true },
  { id: 'mcode', name: 'MiniMax Code', shortName: 'MiniMax', command: 'mcode', terminalOnly: true },
  { id: 'dsh', name: 'DeepSeek Harness', shortName: 'DSH', command: 'dsh', terminalOnly: true },
  { id: 'agy', name: 'Antigravity CLI', shortName: 'Antigravity', command: 'agy', terminalOnly: true },
  { id: 'omp', name: 'Oh My Pi', shortName: 'Oh My Pi', command: 'omp', terminalOnly: true },
  { id: 'copilot', name: 'GitHub Copilot CLI', shortName: 'Copilot', command: 'copilot', terminalOnly: true },
]

export const TERMINAL_PROVIDER_OPTIONS: CliProviderOption[] = CLI_PROVIDER_OPTIONS

export function isTerminalOnlyCli(id: string | undefined): boolean {
  return CLI_PROVIDER_OPTIONS.some(provider => provider.id === id && provider.terminalOnly)
}

export function cliLaunchOptions(hiddenIds: readonly string[]): CliProviderOption[] {
  return CLI_PROVIDER_OPTIONS.filter(provider => cliProviderVisible(provider.id, hiddenIds))
}

export function cliProviderVisible(providerKind: string, hiddenProviderIds: readonly string[]): boolean {
  return !hiddenProviderIds.includes(providerKind)
}

export function cliProviderLabel(providerKind: TerminalProviderKind | string): string {
  if (providerKind === 'local') return 'PowerShell'
  return TERMINAL_PROVIDER_OPTIONS.find((provider) => provider.id === providerKind)?.name ?? String(providerKind)
}

export function cliProviderShortLabel(providerKind: TerminalProviderKind | string): string {
  if (providerKind === 'local') return 'PowerShell'
  return TERMINAL_PROVIDER_OPTIONS.find((provider) => provider.id === providerKind)?.shortName ?? String(providerKind)
}

export function isCliProviderKind(value: string): value is CliProviderKind {
  return CLI_PROVIDER_OPTIONS.some((provider) => provider.id === value)
}
