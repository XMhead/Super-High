import type { CliChatControls, CliChatPendingSettings } from './tauri'

export function historyChatSettings(controls: CliChatControls): CliChatPendingSettings {
  const model = controls.model ? controls.models.find(model => model.id === controls.model) ?? {
    id: controls.model, label: controls.model, description: '', efforts: [], defaultEffort: controls.effort,
  } : undefined
  return {
    ...(model ? { model, effort: controls.effort || model.defaultEffort || undefined } : {}),
    ...(controls.provider === 'codex' && controls.serviceTier ? { fast: ['priority', 'fast'].includes(controls.serviceTier) } : {}),
  }
}
