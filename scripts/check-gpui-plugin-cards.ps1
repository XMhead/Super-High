function Check-PluginCards($window, [IntPtr]$handle, [string]$fixturePlugins) {
  $group = [Windows.Automation.ControlType]::Group
  $tab = [Windows.Automation.ControlType]::TabItem
  $button = [Windows.Automation.ControlType]::Button
  $progressBar = [Windows.Automation.ControlType]::ProgressBar
  if (!$env:SUPERHIGH_GPUI_CARDS_ONLY) {
    Toggle-Pet $handle
    if (-not (Get-Control $window 'Super High 管家' $group)) {
      Click-Pet $window $true
    }
    $panel = Wait-Control $window 'Super High 管家' $group
    $card = Wait-Control $panel 'AizzzAPI 额度' $group
    $balance = Join-Path $fixturePlugins 'aizzzapi-balance/query_balance.py'
    $meter = Wait-Control $card 'AizzzAPI 额度 使用比例' $progressBar
    $range = $meter.GetCurrentPattern([Windows.Automation.RangeValuePattern]::Pattern)
    if ($range.Current.Value -ne 25) { throw 'Channel quota progress must reflect the actual ratio.' }
    [IO.File]::WriteAllText($balance, [IO.File]::ReadAllText($balance).Replace('12.5', '25'))
    $refresh = Wait-Control $card '刷新' $button -Enabled
    $refresh.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
    for ($index=0; $index -lt 30 -and $range.Current.Value -ne 50; $index++) { Start-Sleep -Milliseconds 100 }
    if ($range.Current.Value -ne 50) { throw 'Refreshing the channel quota did not update its progress.' }
    Toggle-Pet $handle
    Write-Host "Native channel quota and progress refresh passed."
  }

  $provider = if ($env:SUPERHIGH_GPUI_CARD_PROVIDER) { $env:SUPERHIGH_GPUI_CARD_PROVIDER } else { 'codex' }
  $title = if ($provider -eq 'claude') { 'C1' } else { 'C2' }
  $providerTab = Wait-Control $window $title $tab
  $selection = $providerTab.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern)
  for ($index=0; $index -lt 25 -and !$selection.Current.IsSelected; $index++) { Start-Sleep -Milliseconds 100 }
  if (!$selection.Current.IsSelected) { throw "The $provider fixture was not selected." }
  $detail = Wait-Control (Wait-Control $window 'CLI 终端' $group) '子 Agent 模型配置检测' $group
  $refresh = Wait-Control $detail '刷新' $button -Enabled
  $refresh.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
  Wait-ViewMessage $window "${provider}：正确 · model fixture-$provider"
  Write-Host "Native model card passed for $provider."
  if ($provider -ne 'codex') { return }
  $model = Join-Path $fixturePlugins 'subagent-model-guard/inspect_config.py'
  [IO.File]::WriteAllText($model, [IO.File]::ReadAllText($model).Replace('fixture-codex','updated-codex'))
  $refresh = Wait-Control $detail '刷新' $button -Enabled
  $refresh.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
  Wait-ViewMessage $window 'codex：正确 · model updated-codex'
  Write-Host 'Native Codex model card refresh passed.'
  Invoke-WorkbenchControl $window '设置'
  Invoke-WorkbenchControl $window '插件' $tab
  $switch = Wait-Control $window '允许加载 子 Agent 模型配置检测' $button
  $switch.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Toggle()
  Invoke-WorkbenchControl $window '返回工作区'
  Wait-ControlGone $window '子 Agent 模型配置检测' $group
  Wait-ControlGone $window '检测子 Agent 模型配置' $button
  Write-Host 'Disabling the model guard removed its card and command.'
}
