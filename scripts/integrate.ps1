# 唯一集成入口：加锁 → 合并 Agent 分支 → 正式构建 → 改名替换在用 EXE → 会话保护下可选重启 → 可选公开同步；-SyncOnly 只做公开同步。
[CmdletBinding()]
param(
  [string[]]$Merge = @(),
  [switch]$Restart,
  [switch]$SyncPublic,
  # 只做会话保护下的重启，不构建、不部署。
  [switch]$RestartOnly,
  # 重启时带 --webview2-automation 启动实际入口，供桌面 CDP 验收。
  [switch]$Automation,
  # 只同步已提交源码：桌面验收通过后补同步，不构建、不部署、不重启。
  [switch]$SyncOnly,
  # GPUI trial uses its existing incremental build and independent shortcut.
  [switch]$Gpui,
  [ValidateSet('None', 'Desktop', 'Mobile', 'Frontend', 'Rust', 'All')][string]$Checks = 'None',
  [string]$Shortcut = (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Super High.lnk')
)

$ErrorActionPreference = 'Stop'
if ($Gpui -and ($Restart -or $RestartOnly -or $Automation -or $SyncPublic -or $SyncOnly)) {
  throw '-Gpui updates the independent preview without restarting the active desktop or publishing.'
}
if ($Gpui -and -not $PSBoundParameters.ContainsKey('Shortcut')) {
  $Shortcut = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Super High GPUI.lnk'
}
if ($RestartOnly -and ($Merge -or $SyncPublic)) { throw '-RestartOnly 不能与 -Merge/-SyncPublic 同时使用' }
if ($SyncOnly -and ($Merge -or $Restart -or $RestartOnly -or $SyncPublic)) { throw '-SyncOnly 不能与 -Merge/-Restart/-RestartOnly/-SyncPublic 同时使用' }
if ($RestartOnly) { $Restart = [switch]$true }
if ($Automation -and -not $Restart) { throw '-Automation 需要配合 -Restart 或 -RestartOnly' }
$repoRoot = Split-Path -Parent $PSScriptRoot
$tmpRoot = Join-Path $repoRoot '.agent\tmp\integrate'
$runDir = Join-Path $tmpRoot (Get-Date -Format 'yyyyMMdd-HHmmss')
New-Item -ItemType Directory -Force -Path $tmpRoot | Out-Null

function Invoke-Git { git -C $repoRoot @args; if ($LASTEXITCODE -ne 0) { throw "git $($args -join ' ') 失败" } }
function Get-Hash([string]$Path) { (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash }
function Normalize-CargoManifestLineEndings([string]$Path) {
  # Tauri writes LF when updating the manifest. Match the checkout's eol=lf
  # before recording the raw build inputs, including for old Windows checkouts.
  $utf8 = [Text.UTF8Encoding]::new($false, $true)
  $source = $utf8.GetString([IO.File]::ReadAllBytes($Path))
  $normalized = $source.Replace("`r`n", "`n")
  if ($source -cne $normalized) {
    [IO.File]::WriteAllText($Path, $normalized, $utf8)
  }
}

function Get-TerminalSessionList([string]$CliPath) {
  $previousEncoding = [Console]::OutputEncoding
  try {
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    $raw = & $CliPath terminal list --json | Out-String
    if ($LASTEXITCODE -ne 0) { throw "terminal list 失败，退出码 $LASTEXITCODE" }
    return $raw | ConvertFrom-Json
  } finally {
    [Console]::OutputEncoding = $previousEncoding
  }
}

# 进程退出时系统自动释放该锁，异常中断不会留下死锁。
$lockPath = Join-Path $tmpRoot 'integrate.lock'
$lockDeadline = (Get-Date).AddMinutes(30)
while ($true) {
  try { $lock = [System.IO.File]::Open($lockPath, 'OpenOrCreate', 'ReadWrite', 'None'); break }
  catch {
    if ((Get-Date) -gt $lockDeadline) { throw "等待其他集成超过 30 分钟（$lockPath 被占用），已放弃" }
    if (-not $lockWaiting) { Write-Host '另一个集成正在进行，等待其完成…' -ForegroundColor Yellow; $lockWaiting = $true }
    Start-Sleep -Seconds 3
  }
}
New-Item -ItemType Directory -Force -Path $runDir | Out-Null
# 持锁后清理旧留档；失败只警告，不影响本轮集成。
try { & (Join-Path $PSScriptRoot 'prune-integrate-runs.ps1') -TmpRoot $tmpRoot -Keep 5 }
catch { Write-Warning "旧集成留档清理未完成：$($_.Exception.Message)" }

$summary = [ordered]@{ merged = @(); commit = $null; buildSeconds = $null; deployed = @{}; running = $false; restarted = $false; automation = [bool]$Automation; restartBlockedBy = @(); publicSync = $null }

function Invoke-PublicSync {
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $repoRoot '.codex\skills\superhigh-public-publish\scripts\publish-public.ps1') -KeepWorktree -Checks $Checks
  if ($LASTEXITCODE -ne 0) { throw '公开源码同步失败；本机部署（若有）已完成' }
  $summary.publicSync = (git -C $repoRoot ls-remote origin refs/heads/main).Split()[0].Substring(0, 12)
}

# 改名后旧进程路径会跟随到 replaced 目录，两处都算在用实例。持有 PTY 的内部会话存在时只报告不重启。
function Invoke-SessionSafeRestart {
  param([switch]$StopOnly)
  $procs = @(Get-Process super-high -ErrorAction SilentlyContinue | Where-Object {
    $_.Path -and ($_.Path -like "$deployDir\*" -or $_.Path -like "$tmpRoot\*")
  })
  $summary.running = $procs.Count -gt 0
  if (-not $Restart) { return }
  if ($procs) {
    $listing = Get-TerminalSessionList (Join-Path $deployDir 'superhigh-cli.exe')
    if (-not $listing.ok) { throw "terminal list 失败，按会话保护不重启：$($listing.error)" }
    $held = @($listing.sessions | Where-Object holdsPtyChild)
    if ($held) {
      $summary.restartBlockedBy = @($held | ForEach-Object { "$($_.providerKind) $($_.title) @ $($_.cwd)" })
      return
    }
    $procs | Stop-Process
    $procs | Wait-Process -Timeout 30 -ErrorAction SilentlyContinue
  }
  if ($StopOnly) { return }
  # 从实际快捷方式解析入口，由桌面 Shell 作父进程；不挂在发起更新的
  # Agent / 工具 Job 下，关闭该对话不会连带结束新应用。
  $link = (New-Object -ComObject WScript.Shell).CreateShortcut($Shortcut)
  $workDir = if ($link.WorkingDirectory) { $link.WorkingDirectory } else { $deployDir }
  $launchArgs = @('__launch-desktop', $entry, $workDir)
  if ($Automation) { $launchArgs += '--webview2-automation' }
  & (Join-Path $deployDir 'superhigh-cli.exe') @launchArgs | Out-Null
  if ($LASTEXITCODE -ne 0) { throw '独立启动 Super High 失败，未回退到会话子进程启动' }
  $deadline = (Get-Date).AddSeconds(30)
  do { Start-Sleep -Milliseconds 500; $live = Get-Process super-high -ErrorAction SilentlyContinue | Where-Object Path -eq $entry }
  while (-not $live -and (Get-Date) -lt $deadline)
  if (-not $live) { throw '启动后 30 秒内未检测到新进程' }
  $summary.restarted = $true
}

try {
  $entry = (New-Object -ComObject WScript.Shell).CreateShortcut($Shortcut).TargetPath
  if (-not $entry -or -not (Test-Path -LiteralPath $entry)) { throw "无法从快捷方式定位实际入口：$Shortcut" }
  $deployDir = Split-Path -Parent $entry
  if ($RestartOnly) {
    Invoke-SessionSafeRestart
    [pscustomobject]$summary | ConvertTo-Json -Depth 3
    return
  }

  if ((git -C $repoRoot branch --show-current) -ne 'private') { throw '主工作区必须位于 private 分支' }
  # 单 Agent 直接构建工作区现状；合并与公开同步只取提交，须先提交。
  if (($Merge -or $SyncPublic -or $SyncOnly) -and (git -C $repoRoot status --porcelain --untracked-files=no)) { throw '-Merge/-SyncPublic/-SyncOnly 需要主工作区无未提交改动；先提交' }
  if ($SyncOnly) {
    $summary.commit = (git -C $repoRoot rev-parse --short HEAD)
    Invoke-PublicSync
    [pscustomobject]$summary | ConvertTo-Json -Depth 3
    return
  }

  foreach ($branch in $Merge) {
    git -C $repoRoot merge --no-edit $branch
    if ($LASTEXITCODE -ne 0) {
      git -C $repoRoot merge --abort
      throw "$branch 与 private 冲突，已撤销合并；让该 Agent 在其工作树执行 git rebase private 解决后重试"
    }
    $summary.merged += $branch
  }
  $summary.commit = (git -C $repoRoot rev-parse --short HEAD)
  if (git -C $repoRoot status --porcelain --untracked-files=no) { $summary.commit += '+uncommitted' }

  if ($Gpui) {
    $expectedEntry = Join-Path $repoRoot '.superhigh/cache/gpui-runtime/superhigh-gpui.exe'
    if ([IO.Path]::GetFullPath($entry) -ne [IO.Path]::GetFullPath($expectedEntry)) {
      throw 'The GPUI shortcut does not point to the preview deployment directory.'
    }
    $watch = [Diagnostics.Stopwatch]::StartNew()
    & (Join-Path $PSScriptRoot 'build-gpui.ps1') -InstallPreview
    $summary.buildSeconds = [int]$watch.Elapsed.TotalSeconds
    $summary.deployed = @{ entry=$entry; sha256=(Get-Hash $entry); kind='GPUI preview' }
    [pscustomobject]$summary | ConvertTo-Json -Depth 3
    return
  }

  # 仅手机页面输入变化时移开旧产物，避免 Vite 清空目录触发批量删除守卫。
  $mobileDist = Join-Path $repoRoot 'dist-mobile'
  & node (Join-Path $repoRoot 'scripts/build-mobile-if-needed.mjs') --check
  if ($LASTEXITCODE -eq 1) {
    if (Test-Path -LiteralPath $mobileDist) { Move-Item -LiteralPath $mobileDist (Join-Path $runDir 'dist-mobile.prev') }
  } elseif ($LASTEXITCODE -ne 0) { throw '手机资源构建状态检查失败' }
  # 与 agent-worktree.ps1 的工作树共用 sccache 依赖缓存；未安装时照常独立编译。
  $sccache = Get-Command sccache -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -First 1
  if (-not $sccache) { $sccache = Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links\sccache.exe' }
  if (-not $env:RUSTC_WRAPPER -and (Test-Path -LiteralPath $sccache)) { $env:RUSTC_WRAPPER = $sccache }
  Normalize-CargoManifestLineEndings (Join-Path $repoRoot 'src-tauri/Cargo.toml')
  $fingerprintScript = Join-Path $PSScriptRoot 'build-input-fingerprint.mjs'
  $inputManifest = Join-Path $runDir 'build-inputs.json'
  $sourceFingerprint = & node $fingerprintScript snapshot $repoRoot $inputManifest
  if ($LASTEXITCODE -ne 0) { throw '记录构建输入失败，已停止构建' }
  $summary.buildInputs = ($sourceFingerprint | ConvertFrom-Json)
  $watch = [Diagnostics.Stopwatch]::StartNew()
  Push-Location $repoRoot
  try { npm run tauri:build -- --no-bundle; if ($LASTEXITCODE -ne 0) { throw '正式构建失败' } }
  finally { Pop-Location }
  $summary.buildSeconds = [int]$watch.Elapsed.TotalSeconds
  & node $fingerprintScript verify $repoRoot $inputManifest | Out-Null
  if ($LASTEXITCODE -ne 0) { throw '构建输入复核失败，已停止部署；冻结源码或使用独立快照重新构建' }

  # Windows 允许改名正在运行的 EXE：旧文件让位后复制新文件，无需先关闭应用。
  $replaced = Join-Path $runDir 'replaced'
  New-Item -ItemType Directory -Force -Path $replaced | Out-Null
  foreach ($name in 'super-high.exe', 'superhigh-cli.exe') {
    $built = Join-Path $repoRoot "src-tauri\target\release\$name"
    $dest = Join-Path $deployDir $name
    if (Test-Path -LiteralPath $dest) {
      $aside = "$dest.replaced-$(Split-Path -Leaf $runDir)"
      try { Rename-Item -LiteralPath $dest (Split-Path -Leaf $aside) }
      catch {
        if ($name -ne 'super-high.exe' -or -not $Restart) { throw }
        Write-Warning '桌面入口被系统锁定；通过会话保护后先停止桌面，再替换并重新启动。'
        Invoke-SessionSafeRestart -StopOnly
        if ($summary.restartBlockedBy.Count) { throw '入口仍被占用，存在持有 PTY 的内部会话，未关闭或替换桌面。' }
        Rename-Item -LiteralPath $dest (Split-Path -Leaf $aside)
      }
      try { Move-Item -LiteralPath $aside (Join-Path $replaced $name) } catch { Write-Warning "旧文件留在 $aside：$($_.Exception.Message)" }
    }
    Copy-Item -LiteralPath $built $dest
    # A low-integrity inherited label makes Windows launch the app with a low
    # token, which cannot write its normal app-data database. Label only the
    # deployed executables; do not change the workspace or app-data ACLs.
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $isElevated = (New-Object Security.Principal.WindowsPrincipal($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    $integrity = if ($isElevated) { 'H' } else { 'M' }
    & icacls.exe $dest /setintegritylevel $integrity | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "无法设置程序完整性级别：$dest" }
    if ((Get-Hash $built) -ne (Get-Hash $dest)) { throw "$name 部署后哈希不一致" }
    $summary.deployed[$name] = (Get-Hash $dest).Substring(0, 12)
  }
  $destMobile = Join-Path $deployDir 'dist-mobile'
  if (Test-Path -LiteralPath $destMobile) { Move-Item -LiteralPath $destMobile (Join-Path $replaced 'dist-mobile') }
  Copy-Item -LiteralPath $mobileDist $destMobile -Recurse

  # Retire the former CLI plugin host alongside the replaced runtime files.
  $destCliPlugins = Join-Path $deployDir 'cli-plugins'
  if (Test-Path -LiteralPath $destCliPlugins) { Move-Item -LiteralPath $destCliPlugins (Join-Path $replaced 'cli-plugins') }

  # Native video is a fixed application resource, never a per-video cache.
  $nativeMedia = Join-Path $repoRoot '.superhigh\cache\native-media'
  $destNativeMedia = Join-Path $deployDir 'native-media'
  New-Item -ItemType Directory -Force -Path $destNativeMedia | Out-Null
  foreach ($resource in Get-ChildItem -LiteralPath $nativeMedia -File -Recurse) {
    $relative = $resource.FullName.Substring($nativeMedia.Length + 1)
    $destination = Join-Path $destNativeMedia $relative
    if ((Test-Path -LiteralPath $destination) -and (Get-Hash $resource.FullName) -eq (Get-Hash $destination)) { continue }
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $destination) | Out-Null
    if (Test-Path -LiteralPath $destination) {
      $previous = Join-Path $replaced "native-media\$relative"
      New-Item -ItemType Directory -Force -Path (Split-Path -Parent $previous) | Out-Null
      Move-Item -LiteralPath $destination -Destination $previous
    }
    Copy-Item -LiteralPath $resource.FullName -Destination $destination
    if ((Get-Hash $resource.FullName) -ne (Get-Hash $destination)) { throw "原生视频资源部署后哈希不一致：$relative" }
  }

  # The desktop shortcut may use this standalone icon. Keep it aligned with
  # the bundled icon, then tell Explorer which items changed after replacement.
  $desktopIcon = Join-Path $deployDir 'superhigh.ico'
  Copy-Item -LiteralPath (Join-Path $repoRoot 'src-tauri\icons\icon.ico') -Destination $desktopIcon -Force
  if (-not ('SuperHigh.DeploymentShell' -as [type])) {
    Add-Type -Namespace SuperHigh -Name DeploymentShell -MemberDefinition '[DllImport("shell32.dll", CharSet = CharSet.Unicode)] public static extern void SHChangeNotify(uint eventId, uint flags, string item1, IntPtr item2);'
  }
  foreach ($changedPath in @($entry, $desktopIcon, $Shortcut)) {
    [SuperHigh.DeploymentShell]::SHChangeNotify(0x00002000, 0x0005, $changedPath, [IntPtr]::Zero)
  }

  Invoke-SessionSafeRestart

  if ($SyncPublic) { Invoke-PublicSync }
} catch {
  $summary.error = $_.Exception.Message
  throw
} finally {
  $lock.Dispose()
  # 留档供其他 Agent 判断上一轮集成停在哪一步。
  [pscustomobject]$summary | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath (Join-Path $runDir 'summary.json') -Encoding utf8
}
[pscustomobject]$summary | ConvertTo-Json -Depth 3
