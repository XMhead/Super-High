export const SETTINGS_SECTION_IDS = ['account', 'general', 'appearance', 'config', 'skills', 'editors', 'automation', 'shortcuts', 'mobile', 'cli', 'storage', 'usage', 'updates', 'plugins', 'cc-switch', 'channels'] as const
export type SettingsSection = typeof SETTINGS_SECTION_IDS[number]
