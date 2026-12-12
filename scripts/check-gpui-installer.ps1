param(
  [Parameter(Mandatory)][string]$Exe,
  [ValidateRange(2, 64)][int]$BackgroundDesktop = 2,
  [switch]$ExpectRegistryDenied
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'gpui-desktop.ps1')
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$desktopId = Get-GpuiDesktopId $BackgroundDesktop
$testId = [Guid]::NewGuid().ToString('N')
$root = Split-Path -Parent $PSScriptRoot
# The workspace can carry a low integrity label. The normal user temp directory
# lets the silent setup exercise the same registry writes as an installed app.
$installerRoot = Join-Path $env:LOCALAPPDATA 'Temp'
$fixture = Join-Path $installerRoot $testId
$installed = Join-Path $fixture 'installed'
$application = Join-Path $installed 'superhigh-gpui.exe'
$helper = Join-Path $installed 'superhigh-cli.exe'
$data = Join-Path $fixture 'data'
$registry = "Software\SuperHigh\GPUIInstallerTests\$testId"
$uninstallKey = "$registry\Software\Microsoft\Windows\CurrentVersion\Uninstall\SuperHigh.GPUI.Preview"
$classes = "$registry\Software\Classes"
$exePath = (Get-Item -LiteralPath $Exe).FullName
$managedProcesses = [Collections.Generic.List[Diagnostics.Process]]::new()

function Start-FixtureProcess([string]$Path, [string]$Arguments) {
  $info = [Diagnostics.ProcessStartInfo]::new($Path, $Arguments)
  $info.UseShellExecute = $false
  $info.CreateNoWindow = $true
  $info.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden
  $info.WorkingDirectory = $fixture
  $info.EnvironmentVariables['TEMP'] = $fixture
  $info.EnvironmentVariables['TMP'] = $fixture
  $info.EnvironmentVariables['SUPERHIGH_GPUI_DATA_DIR'] = $data
  $info.EnvironmentVariables['SUPERHIGH_GPUI_NO_ACTIVATE'] = '1'
  $info.EnvironmentVariables['SUPERHIGH_GPUI_DESKTOP_ID'] = $desktopId.ToString()
  $process = [Diagnostics.Process]::Start($info)
  $managedProcesses.Add($process)
  Write-Verbose "Started $([IO.Path]::GetFileName($Path)) as $($process.Id) at $($process.StartTime)."
  return $process
}

function Assert-Exit($Process, [int]$Code) {
  if (!$Process.WaitForExit(20000)) { throw "Fixture process $($Process.Id) did not exit." }
  if ($Process.ExitCode -ne $Code) { throw "Fixture process $($Process.Id) returned $($Process.ExitCode), expected $Code." }
}

function Assert-InstallLocation([bool]$Present) {
  $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($uninstallKey)
  try {
    if ($Present) {
      if (!$key -or $key.GetValue('InstallLocation') -ne $installed) { throw 'Installed path was not registered.' }
    } elseif ($key) {
      throw 'The isolated installation registration remains.'
    }
  } finally {
    if ($key) { $key.Dispose() }
  }
}

function Assert-Hash([string]$Path, [string]$Hash) {
  if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ne $Hash) { throw "Unexpected file content at $Path." }
}

function Assert-Associations([bool]$Present) {
  $mappings = [ordered]@{
    Markdown = @('.md')
    Word = @('.doc', '.docx')
    Pdf = @('.pdf')
    Video = @('.mp4', '.webm', '.ogg', '.ogv', '.mov')
  }
  foreach ($mapping in $mappings.GetEnumerator()) {
    $id = "SuperHigh.GPUI.$($mapping.Key)"
    $arguments = if ($mapping.Key -eq 'Video') { ' --media-viewer' } else { '' }
    $expected = '"{0}"{1} "%1"' -f $application, $arguments
    $program = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("$classes\$id")
    try {
      if (!$Present) {
        if ($program) { throw "ProgID $id remains after uninstall." }
      } else {
        if (!$program) { throw "ProgID $id is missing." }
        $command = $program.OpenSubKey('shell\open\command')
        try {
          if (!$command -or $command.GetValue('') -ne $expected) { throw "Unexpected open command for $id." }
        } finally { if ($command) { $command.Dispose() } }
      }
    } finally { if ($program) { $program.Dispose() } }
    foreach ($extension in $mapping.Value) {
      $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("$classes\$extension\OpenWithProgids")
      try {
        $registered = $key -and $key.GetValueNames() -contains $id
        if ($registered -ne $Present) { throw "Unexpected Open With state for $extension and $id." }
      } finally { if ($key) { $key.Dispose() } }
    }
  }
}

function Wait-Window($Process) {
  $pidFilter = [Windows.Automation.PropertyCondition]::new(
    [Windows.Automation.AutomationElement]::ProcessIdProperty, $Process.Id
  )
  $desktop = [Windows.Automation.AutomationElement]::RootElement
  $lastFailure = ''
  for ($attempt = 0; $attempt -lt 150; $attempt++) {
    $Process.Refresh()
    if ($Process.HasExited) { throw "Fixture process $($Process.Id) exited before opening a window." }
    $handles = @($Process.MainWindowHandle) + @(
      $desktop.FindAll([Windows.Automation.TreeScope]::Children, $pidFilter) |
        Where-Object { $_.Current.ClassName -eq 'Zed::Window' } |
        ForEach-Object { [IntPtr]$_.Current.NativeWindowHandle }
    )
    foreach ($handle in $handles | Where-Object { $_ -ne [IntPtr]::Zero } | Select-Object -Unique) {
      try {
        $window = [Windows.Automation.AutomationElement]::FromHandle($handle)
        if ($window.Current.ProcessId -ne $Process.Id -or $window.Current.ClassName -ne 'Zed::Window') { continue }
        $actualDesktop = [GpuiDesktop]::DesktopId($handle)
      } catch [System.Management.Automation.MethodInvocationException] {
        $lastFailure = $_.Exception.GetBaseException().Message
        continue
      }
      if ($actualDesktop -eq $desktopId) { return }
      $lastFailure = "window belongs to $actualDesktop, expected $desktopId"
    }
    Start-Sleep -Milliseconds 100
  }
  throw "Fixture process $($Process.Id) did not open a workbench on desktop $BackgroundDesktop. $lastFailure"
}

function Close-Window($Process) {
  for ($attempt = 0; $attempt -lt 20 -and !$Process.HasExited; $attempt++) {
    $null = $Process.CloseMainWindow()
    if ($Process.WaitForExit(500)) { return }
  }
  if (!$Process.HasExited) { throw "The fixture window $($Process.Id) did not close." }
}

try {
  $setup = & (Join-Path $PSScriptRoot 'build-gpui-installer.ps1') -Exe $exePath -TestId $testId -TestRoot $installerRoot
  if ((Get-Item -LiteralPath $setup).Directory.FullName -ne $fixture) { throw 'The installer was not built in its isolated directory.' }

  if ($ExpectRegistryDenied) {
    Assert-Exit (Start-FixtureProcess $setup '/S') 2
    if (Test-Path -LiteralPath $installed) { throw 'A rejected install extracted its payload.' }
    Assert-InstallLocation $false

    [IO.Directory]::CreateDirectory($installed) | Out-Null
    [IO.File]::WriteAllText($application, 'previous desktop version')
    [IO.File]::WriteAllText($helper, 'previous terminal helper')
    $previousApp = (Get-FileHash -LiteralPath $application).Hash
    $previousHelper = (Get-FileHash -LiteralPath $helper).Hash
    $lock = [IO.File]::Open($helper, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    try { Assert-Exit (Start-FixtureProcess $setup '/S') 1 } finally { $lock.Dispose() }
    Assert-Exit (Start-FixtureProcess $setup '/S') 2
    Assert-Hash $application $previousApp
    Assert-Hash $helper $previousHelper
    if (@(Get-ChildItem -LiteralPath $installed).Count -ne 2) { throw 'The rejected update wrote additional files.' }
    Assert-InstallLocation $false
    [pscustomobject]@{ FreshInstallDenied = 'passed'; PreviousPayloadPreserved = 'passed'; HelperLock = 'passed' }
    return
  }

  Assert-Exit (Start-FixtureProcess $setup '/S') 0
  Assert-InstallLocation $true
  $appHash = (Get-FileHash -LiteralPath $exePath).Hash
  Assert-Hash $application $appHash
  Assert-Hash $helper ((Get-FileHash -LiteralPath (Join-Path (Split-Path -Parent $exePath) 'superhigh-cli.exe')).Hash)
  Assert-Hash (Join-Path $installed 'dist-mobile/index.mobile.html') ((Get-FileHash -LiteralPath (Join-Path $root 'dist-mobile/index.mobile.html')).Hash)
  $shell = New-Object -ComObject WScript.Shell
  foreach ($name in @('Desktop.lnk', 'Start Menu.lnk')) {
    $shortcut = $shell.CreateShortcut((Get-Item -LiteralPath (Join-Path $installed $name)).FullName)
    if ($shortcut.TargetPath -ne $application) { throw "Unexpected target for $name." }
  }
  Assert-Associations $true
  $imageId = 'SuperHigh.GPUI.ImageViewer'
  if (Test-Path -LiteralPath "HKCU:\$classes\$imageId") { throw 'A fresh installation enabled the optional image viewer.' }

  $lock = [IO.File]::Open($helper, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
  try { Assert-Exit (Start-FixtureProcess $setup '/S') 1 } finally { $lock.Dispose() }
  $project = Join-Path $fixture 'project'
  $projectKeep = Join-Path $project '.superhigh/keep.txt'
  [IO.Directory]::CreateDirectory((Split-Path -Parent $projectKeep)) | Out-Null
  [IO.File]::WriteAllText($projectKeep, 'preserve project data')
  $old = Start-FixtureProcess $shortcut.TargetPath ('"{0}"' -f $project)
  Wait-Window $old
  # _?= keeps the NSIS process in place so the blocked exit code is observable.
  Assert-Exit (Start-FixtureProcess (Join-Path $installed 'uninstall.exe') "/S _?=$installed") 1
  Assert-InstallLocation $true
  $update = Start-FixtureProcess $setup "/S /SUPERHIGH_UPDATE_PID=$($old.Id) /SUPERHIGH_DESKTOP_ID=$desktopId"
  if ($update.WaitForExit(800)) { throw 'The installer did not wait for the old workbench.' }
  Close-Window $old
  Assert-Exit $update 0
  $restarted = $null
  for ($attempt = 0; $attempt -lt 100; $attempt++) {
    $restart = Get-CimInstance Win32_Process -Filter "Name='superhigh-gpui.exe'" |
      Where-Object { $_.ExecutablePath -eq $application -and $_.ParentProcessId -eq $update.Id } |
      Select-Object -First 1
    if ($restart) { $restarted = Get-Process -Id $restart.ProcessId; break }
    Start-Sleep -Milliseconds 100
  }
  if (!$restarted) { throw 'The updated workbench did not restart.' }
  $managedProcesses.Add($restarted)
  Wait-Window $restarted
  Close-Window $restarted
  Assert-Hash $application $appHash
  Assert-InstallLocation $true

  $keep = @(
    (Join-Path $installed 'unmanaged.txt')
    (Join-Path $installed 'dist-mobile/unmanaged.txt')
    (Join-Path $installed 'native-media/unmanaged.txt')
  )
  $keepData = Join-Path $data 'unmanaged.txt'
  foreach ($path in $keep) { [IO.File]::WriteAllText($path, 'preserve an unmanaged file') }
  [IO.File]::WriteAllText($keepData, 'preserve application data')
  $imageOpenWith = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey("$classes\.png\OpenWithProgids")
  try {
    $imageOpenWith.SetValue($imageId, '')
    $imageOpenWith.SetValue('Other.ImageViewer', '')
  } finally { $imageOpenWith.Dispose() }
  $imageCommand = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey("$classes\$imageId\shell\open\command")
  try { $imageCommand.SetValue('', ('"{0}" --media-viewer "%1"' -f $application)) } finally { $imageCommand.Dispose() }
  Assert-Exit (Start-FixtureProcess (Join-Path $installed 'uninstall.exe') '/S') 0
  for ($attempt = 0; $attempt -lt 100; $attempt++) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($uninstallKey)
    if (!$key -and !(Test-Path -LiteralPath $application)) { break }
    if ($key) { $key.Dispose() }
    Start-Sleep -Milliseconds 100
  }
  foreach ($path in @($application, $helper, (Join-Path $installed 'Desktop.lnk'), (Join-Path $installed 'Start Menu.lnk'), (Join-Path $installed 'dist-mobile/index.mobile.html'))) {
    if (Test-Path -LiteralPath $path) { throw "Uninstall did not remove $path." }
  }
  Assert-InstallLocation $false
  Assert-Associations $false
  if (Test-Path -LiteralPath "HKCU:\$classes\$imageId") { throw 'The installed image viewer ProgID remains after uninstall.' }
  $imageOpenWith = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("$classes\.png\OpenWithProgids")
  try {
    if (!$imageOpenWith -or $imageOpenWith.GetValueNames() -contains $imageId -or $imageOpenWith.GetValueNames() -notcontains 'Other.ImageViewer') {
      throw 'Uninstall did not preserve the unrelated image viewer alongside removing its own registration.'
    }
  } finally { if ($imageOpenWith) { $imageOpenWith.Dispose() } }
  foreach ($path in $keep) {
    if ([IO.File]::ReadAllText($path) -ne 'preserve an unmanaged file') { throw "Uninstall changed $path." }
  }
  if ([IO.File]::ReadAllText($keepData) -ne 'preserve application data') { throw 'Uninstall changed application data.' }
  if ([IO.File]::ReadAllText($projectKeep) -ne 'preserve project data') { throw 'Silent uninstall changed project data.' }
  [pscustomobject]@{ Install = 'passed'; HelperLock = 'passed'; RunningUninstallLock = 'passed'; Restart = 'passed'; Desktop = $BackgroundDesktop; Uninstall = 'passed'; UnmanagedFile = 'preserved'; AppData = 'preserved' }
} finally {
  foreach ($process in $managedProcesses) {
    if (!$process.HasExited) {
      $null = $process.CloseMainWindow()
      if (!$process.WaitForExit(3000)) {
        $process.Kill()
        if (!$process.WaitForExit(3000)) { throw "The isolated fixture process $($process.Id) is still running." }
      }
    }
    $process.Dispose()
  }
  if ($registry -match '^Software\\SuperHigh\\GPUIInstallerTests\\[a-f0-9]{32}$') {
    [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($registry, $false)
  }
  if (Test-Path -LiteralPath $fixture) {
    $item = Get-Item -LiteralPath $fixture
    $expectedParent = (Resolve-Path -LiteralPath $installerRoot).Path
    if ($item.Parent.FullName -ne $expectedParent -or $item.Name -ne $testId -or $item.LinkType) {
      throw 'The installer fixture path changed.'
    }
    Remove-Item -LiteralPath $item.FullName -Recurse -Force
  }
}
