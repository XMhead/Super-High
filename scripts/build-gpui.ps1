param(
  [switch]$Release,
  [switch]$InstallPreview,
  [switch]$Run,
  [string]$Workspace,
  [string]$AgentHost
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$buildRoot = Join-Path $root '.agent/tmp/gpui-build'
$manifest = Join-Path $root 'src-gpui/Cargo.toml'
[IO.Directory]::CreateDirectory($buildRoot) | Out-Null

if ($Workspace -and -not $Run) { throw '-Workspace requires -Run.' }
if ($Workspace) {
  $directory = Get-Item -LiteralPath $Workspace
  if (-not $directory.PSIsContainer) { throw 'The workspace must be a directory.' }
  $Workspace = $directory.FullName
}
if ($AgentHost) { $AgentHost = (Resolve-Path -LiteralPath $AgentHost).Path }

function Copy-GpuiMediaResources([string]$Destination) {
  $source = Join-Path $root '.superhigh/cache/native-media'
  $media = Join-Path $Destination 'native-media'
  [IO.Directory]::CreateDirectory($media) | Out-Null
  foreach ($asset in Get-ChildItem -LiteralPath $source -File) {
    $target = Join-Path $media $asset.Name
    $hash = (Get-FileHash -LiteralPath $asset.FullName).Hash
    if ((Test-Path -LiteralPath $target) -and (Get-FileHash -LiteralPath $target).Hash -eq $hash) { continue }
    Copy-Item -LiteralPath $asset.FullName -Destination $target
    if ((Get-FileHash -LiteralPath $target).Hash -ne $hash) { throw "GPUI media resource differs from the pinned build. $($asset.Name)" }
  }
}

$previous = @{ Path = $env:Path; CARGO_TARGET_DIR = $env:CARGO_TARGET_DIR; TEMP = $env:TEMP; TMP = $env:TMP; SUPERHIGH_EDITOR_RUNTIME_DIR = $env:SUPERHIGH_EDITOR_RUNTIME_DIR }
try {
  if (-not (Get-Command cmake -ErrorAction SilentlyContinue)) {
    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
    if (Test-Path -LiteralPath $vswhere) {
      $cmake = & $vswhere -latest -products '*' -find 'Common7/IDE/CommonExtensions/Microsoft/CMake/CMake/bin/cmake.exe' | Select-Object -First 1
      if ($cmake) { $env:Path = "$(Split-Path -Parent $cmake);$env:Path" }
    }
  }
  $env:CARGO_TARGET_DIR = Join-Path $buildRoot 'target'
  $env:TEMP = $buildRoot
  $env:TMP = $buildRoot
  $env:SUPERHIGH_EDITOR_RUNTIME_DIR = Join-Path $buildRoot 'editor-runtime'
  Push-Location -LiteralPath $root
  try {
    & node ./scripts/build-gpui-editor-runtime.mjs $env:SUPERHIGH_EDITOR_RUNTIME_DIR
    if ($LASTEXITCODE -ne 0) { throw "Editor runtime build failed with exit code $LASTEXITCODE." }
    & node ./scripts/prepare-native-media.mjs
    if ($LASTEXITCODE -ne 0) { throw "Native media preparation failed with exit code $LASTEXITCODE." }
  } finally {
    Pop-Location
  }
  $buildArgs = @('build', '--locked', '--manifest-path', $manifest)
  $profile = 'debug'
  if ($Release) {
    $buildArgs += '--release'
    $profile = 'release'
  }
  & cargo @buildArgs
  if ($LASTEXITCODE -ne 0) { throw "GPUI build failed with exit code $LASTEXITCODE." }

  $exe = Join-Path $env:CARGO_TARGET_DIR "$profile/superhigh-gpui.exe"
  Copy-GpuiMediaResources (Split-Path -Parent $exe)
  if ($InstallPreview -and -not $AgentHost) {
    # Let Cargo reuse the Tauri CLI build when its inputs are unchanged.
    $gpuiTarget = $env:CARGO_TARGET_DIR
    $env:CARGO_TARGET_DIR = Join-Path $root 'src-tauri/target'
    try {
      & cargo build --locked --manifest-path (Join-Path $root 'src-tauri/Cargo.toml') --bin superhigh-cli
      if ($LASTEXITCODE -ne 0) { throw "GPUI CLI build failed with exit code $LASTEXITCODE." }
      $AgentHost = Join-Path $env:CARGO_TARGET_DIR 'debug/superhigh-cli.exe'
    } finally {
      $env:CARGO_TARGET_DIR = $gpuiTarget
    }
  }
  if ($InstallPreview) {
    $runtime = Join-Path $root '.superhigh/cache/gpui-runtime'
    $entry = Join-Path $runtime 'superhigh-gpui.exe'
    $active = Get-Process -Name 'superhigh-gpui' -ErrorAction SilentlyContinue |
      Where-Object { $_.Path -eq $entry }
    if ($active) { throw 'Close the GPUI preview before replacing its executable.' }
    [IO.Directory]::CreateDirectory($runtime) | Out-Null
    Copy-GpuiMediaResources $runtime
    Copy-Item -LiteralPath $exe -Destination $entry
    if ((Get-FileHash -LiteralPath $exe).Hash -ne (Get-FileHash -LiteralPath $entry).Hash) {
      throw 'The installed GPUI preview differs from the build.'
    }
    $exe = $entry
  }
  if ($AgentHost) {
    $helper = Join-Path (Split-Path -Parent $exe) 'superhigh-cli.exe'
    $helperHash = (Get-FileHash -LiteralPath $AgentHost).Hash
    if ($AgentHost -ne $helper -and (!(Test-Path -LiteralPath $helper) -or (Get-FileHash -LiteralPath $helper).Hash -ne $helperHash)) {
      Copy-Item -LiteralPath $AgentHost -Destination $helper
    }
    if ((Get-FileHash -LiteralPath $AgentHost).Hash -ne (Get-FileHash -LiteralPath $helper).Hash) {
      throw 'The preview Agent session helper differs from the selected build.'
    }
  }
  Write-Output $exe
  if ($Run) {
    if ($Workspace) { & $exe $Workspace } else { & $exe }
    if ($LASTEXITCODE -ne 0) { throw "GPUI application exited with code $LASTEXITCODE." }
  }
} finally {
  foreach ($variable in $previous.Keys) {
    [Environment]::SetEnvironmentVariable($variable, $previous[$variable], 'Process')
  }
}
