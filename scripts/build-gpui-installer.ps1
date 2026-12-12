param(
  [Parameter(Mandatory)][string]$Exe,
  [string]$MakeNsis,
  [guid]$TestId,
  [string]$TestRoot
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$Exe = (Get-Item -LiteralPath $Exe).FullName
if ([IO.Path]::GetFileName($Exe) -ne 'superhigh-gpui.exe') {
  throw 'Select a built superhigh-gpui.exe.'
}
$payload = Split-Path -Parent $Exe
$mobile = Join-Path $root 'dist-mobile'
$icon = Join-Path $root 'src-tauri/icons/icon.ico'
$definition = Join-Path $root 'src-gpui/windows/preview-installer.nsi'
$required = @(
  (Join-Path $payload 'superhigh-cli.exe')
  (Join-Path $payload 'native-media/libmpv-2.dll')
  (Join-Path $payload 'native-media/LICENSE.GPL')
  (Join-Path $payload 'native-media/LICENSE.LGPL')
  (Join-Path $payload 'native-media/Copyright')
  (Join-Path $payload 'native-media/SOURCE.txt')
  (Join-Path $payload 'native-media/source.json')
  $icon
)
foreach ($file in $required) {
  if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing package input: $file" }
}

if (-not $MakeNsis) {
  $command = Get-Command makensis.exe -CommandType Application -ErrorAction SilentlyContinue
  $MakeNsis = if ($command) { $command.Source } else { Join-Path $env:LOCALAPPDATA 'tauri/NSIS/makensis.exe' }
}
$MakeNsis = (Get-Item -LiteralPath $MakeNsis).FullName
$output = Join-Path $root '.agent/tmp/gpui-build/installer'
$isolated = $PSBoundParameters.ContainsKey('TestId')
if ($TestRoot -and !$isolated) { throw '-TestRoot requires -TestId.' }
if ($isolated) {
  if ($TestId -eq [guid]::Empty) { throw 'Select a nonempty test ID.' }
  if ($TestRoot) { $output = (Get-Item -LiteralPath $TestRoot).FullName }
  $output = Join-Path $output $TestId.ToString('N')
}
[IO.Directory]::CreateDirectory($output) | Out-Null
$destination = Join-Path $output 'superhigh-gpui-preview-setup.exe'
$pending = Join-Path $output 'superhigh-gpui-preview-setup.pending.exe'
$mobileUninstall = Join-Path $output "$([Guid]::NewGuid().ToString('N')).nsh"

# NSIS inputs are always explicit, so packaging reuses the same verified desktop build.
Push-Location -LiteralPath $root
try {
  & node ./scripts/build-mobile-if-needed.mjs | Out-Host
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath (Join-Path $mobile 'index.mobile.html') -PathType Leaf)) {
    throw 'The mobile frontend is missing or could not be built.'
  }
  # Generate the uninstall list from the exact resource payload. Preserve any
  # extra files written after installation and remove only empty directories.
  $mobilePrefix = $mobile.TrimEnd('\') + '\'
  $resources = @(Get-ChildItem -LiteralPath $mobile -Recurse -Force)
  $instructions = foreach ($resource in $resources | Where-Object { -not $_.PSIsContainer }) {
    $relative = $resource.FullName.Substring($mobilePrefix.Length).Replace('$', '$$')
    'Delete "$INSTDIR\dist-mobile\' + $relative + '"'
  }
  $instructions = @($instructions) + @(foreach ($directory in $resources | Where-Object PSIsContainer | Sort-Object { $_.FullName.Length } -Descending) {
    $relative = $directory.FullName.Substring($mobilePrefix.Length).Replace('$', '$$')
    'RMDir "$INSTDIR\dist-mobile\' + $relative + '"'
  }) + 'RMDir "$INSTDIR\dist-mobile"'
  [IO.File]::WriteAllLines($mobileUninstall, [string[]]$instructions, [Text.UTF8Encoding]::new($true))
  $arguments = @(
    '/NOCD', '/WX', '/V2', '/INPUTCHARSET', 'UTF8',
    "/DPAYLOAD=$payload", "/DMOBILE=$mobile", "/DAPP_ICON=$icon", "/DOUTPUT=$pending", "/DMOBILE_UNINSTALL=$mobileUninstall"
  )
  if ($isolated) {
    $arguments += @("/DTEST_ID=$($TestId.ToString('N'))", "/DTEST_DIR=$(Join-Path $output 'installed')")
  }
  & $MakeNsis @arguments $definition | Out-Host
  if ($LASTEXITCODE -ne 0) { throw "NSIS failed with exit code $LASTEXITCODE." }
  [IO.File]::Copy($pending, $destination, $true)
} finally {
  if (Test-Path -LiteralPath $mobileUninstall -PathType Leaf) { Remove-Item -LiteralPath $mobileUninstall }
  if (Test-Path -LiteralPath $pending -PathType Leaf) { Remove-Item -LiteralPath $pending }
  Pop-Location
}
Write-Output $destination
