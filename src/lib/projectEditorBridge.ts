import bridge from './projectEditorBridgeFrame.js?raw'

export function buildProjectEditorBridgeScript(uiRuntimeUrl = '') {
  return bridge
    .replace('__SUPERHIGH_IUI_RUNTIME__', () => JSON.stringify(uiRuntimeUrl))
    .replace('__SUPERHIGH_NATIVE_CHANNEL__', '{}')
}
