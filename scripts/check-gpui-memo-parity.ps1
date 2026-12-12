# Run against a built GPUI and CLI pair, with no foreground or global input.
param(
  [Parameter(Mandatory)][string]$Exe,
  [Parameter(Mandatory)][string]$Cli,
  [ValidateRange(2, 99)][int]$BackgroundDesktop = 2
)

$ErrorActionPreference = 'Stop'
$exePath = (Resolve-Path -LiteralPath $Exe).Path
$cliPath = (Resolve-Path -LiteralPath $Cli).Path
. (Join-Path $PSScriptRoot 'gpui-desktop.ps1')
$desktopId = Get-GpuiDesktopId $BackgroundDesktop
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes

if (-not ('GpuiMemoParity' -as [type])) {
  Add-Type @"
using System;
using System.Net;
using System.Net.Sockets;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Runtime.InteropServices;
public static class GpuiMemoParity {
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr h, ref Point p);
    struct Point { public int X, Y; }
    public static void Click(IntPtr hwnd, int x, int y) {
        var point = new Point { X = x, Y = y };
        if (!ScreenToClient(hwnd, ref point)) throw new InvalidOperationException("Invalid fixture window");
        var at = (IntPtr)((point.X & 0xffff) | (point.Y << 16));
        if (!PostMessage(hwnd, 0x200, IntPtr.Zero, at) ||
            !PostMessage(hwnd, 0x201, (IntPtr)1, at) ||
            !PostMessage(hwnd, 0x202, IntPtr.Zero, at))
            throw new InvalidOperationException("Failed to post fixture click");
    }
    public static Task<string> ServeTitle(TcpListener listener) {
        return Task.Run(async () => {
            using (var client = await listener.AcceptTcpClientAsync()) {
                client.ReceiveTimeout = 3000;
                client.SendTimeout = 3000;
                using (var stream = client.GetStream())
                using (var reader = new StreamReader(stream, Encoding.ASCII)) {
                    var request = reader.ReadLine();
                    for (int i = 0; i < 64 && !String.IsNullOrEmpty(reader.ReadLine()); i++) {}
                    const string body = "<title>Memo parity &amp; title</title>";
                    var response = Encoding.ASCII.GetBytes(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nConnection: close\r\nContent-Length: " +
                        body.Length + "\r\n\r\n" + body);
                    stream.Write(response, 0, response.Length);
                    return request;
                }
            }
        });
    }
}
"@
}

function Wait-MemoCondition([scriptblock]$Check, [string]$Description) {
  $deadline = [DateTime]::UtcNow.AddSeconds(12)
  do {
    $found = & $Check
    if ($found) { return $found }
    Start-Sleep -Milliseconds 100
  } while ([DateTime]::UtcNow -lt $deadline)
  throw "Timed out waiting for $Description."
}

function Find-MemoControl([string]$Label) {
  $byName = [Windows.Automation.PropertyCondition]::new(
    [Windows.Automation.AutomationElement]::NameProperty, $Label)
  return $window.FindFirst([Windows.Automation.TreeScope]::Descendants, $byName)
}

function Read-MemoField([string]$Label) {
  $control = Find-MemoControl $Label
  if ($control) { return $control.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value }
}

function Invoke-MemoButton([string]$Label) {
  $control = Wait-MemoCondition { Find-MemoControl $Label } $Label
  $invoke = $null
  if ($control.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$invoke)) {
    $invoke.Invoke()
    return
  }
  $bounds = $control.Current.BoundingRectangle
  if ($bounds.IsEmpty -or $control.Current.ProcessId -ne $fixture.Id) {
    throw "Cannot target $Label within the fixture window."
  }
  [GpuiMemoParity]::Click($handle, ($bounds.X + $bounds.Width / 2), ($bounds.Y + $bounds.Height / 2))
}

function Invoke-MemoCli([string[]]$Tokens) {
  $raw = & $cliPath memo @Tokens --host gpui --json
  if ($LASTEXITCODE -ne 0) { throw "Memo CLI failed: $($Tokens[0])." }
  $response = $raw | ConvertFrom-Json
  if (-not $response.ok) { throw $response.error }
  return $response.result
}

$fixtureRoot = Join-Path ([IO.Path]::GetTempPath()) ('superhigh-memo-parity-' + [guid]::NewGuid().ToString('N'))
$workspace = Join-Path $fixtureRoot 'workspace'
$data = Join-Path $fixtureRoot 'data'
$endpoint = Join-Path $data 'cache/files-control.json'
$oldEndpoint = $env:SUPERHIGH_GPUI_FILES_CONTROL
$fixture = $null
$listener = $null
$fixtureStarted = $null
try {
  $null = [IO.Directory]::CreateDirectory($workspace)
  $null = [IO.Directory]::CreateDirectory($data)
  [IO.File]::WriteAllText((Join-Path $data 'desktop-onboarding-dismissed.json'), 'true')
  $claude = Join-Path $fixtureRoot 'claude'
  $history = Join-Path $claude 'projects/fixture'
  $null = [IO.Directory]::CreateDirectory($history)
  $session = [guid]::NewGuid().ToString()
  $archive = Join-Path $history "$session.jsonl"
  $stamp = [DateTime]::UtcNow.ToString('o')
  $archiveEntries = @(
    @{type='user'; cwd=$workspace; sessionId=$session; timestamp=$stamp; uuid=$session; promptId=$session; message=@{role='user';content='Memo archive fixture'}}
    @{type='assistant'; cwd=$workspace; sessionId=$session; timestamp=$stamp; message=@{role='assistant';model='fixture';content=@(@{type='text';text='Memo archive fixture answer'})}}
    @{type='system'; cwd=$workspace; sessionId=$session; timestamp=$stamp; subtype='turn_duration';durationMs=100}
  )
  $archiveText = (($archiveEntries | ForEach-Object { $_ | ConvertTo-Json -Compress -Depth 8 }) -join "`n") + "`n"
  [IO.File]::WriteAllText($archive, $archiveText)
  $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
  $listener.Start()
  $titleRequest = [GpuiMemoParity]::ServeTitle($listener)
  $proxy = 'http://127.0.0.1:' + $listener.LocalEndpoint.Port
  $launch = [Diagnostics.ProcessStartInfo]::new($exePath, ('"{0}"' -f $workspace))
  $launch.WorkingDirectory = Split-Path -Parent $exePath
  $launch.UseShellExecute = $false
  $launch.EnvironmentVariables['SUPERHIGH_GPUI_DATA_DIR'] = $data
  $launch.EnvironmentVariables['SUPERHIGH_GPUI_DESKTOP_ID'] = $desktopId.ToString()
  $launch.EnvironmentVariables['SUPERHIGH_GPUI_NO_ACTIVATE'] = '1'
  $launch.EnvironmentVariables['SUPERHIGH_GPUI_FILES_CONTROL'] = $endpoint
  $launch.EnvironmentVariables['CODEX_HOME'] = Join-Path $fixtureRoot 'codex'
  $launch.EnvironmentVariables['CLAUDE_CONFIG_DIR'] = $claude
  $launch.EnvironmentVariables['HTTP_PROXY'] = $proxy
  $launch.EnvironmentVariables['HTTPS_PROXY'] = $proxy
  $launch.EnvironmentVariables.Remove('NO_PROXY')
  $env:SUPERHIGH_GPUI_FILES_CONTROL = $endpoint

  $fixture = [Diagnostics.Process]::Start($launch)
  $fixtureStarted = $fixture.StartTime
  Write-Verbose "GPUI memo fixture PID $($fixture.Id), started $fixtureStarted, data $data"
  $handle = Wait-MemoCondition {
    $fixture.Refresh()
    if ($fixture.HasExited) { throw "GPUI fixture exited: $($fixture.ExitCode)." }
    if ($fixture.MainWindowHandle -ne [IntPtr]::Zero -and [GpuiDesktop]::DesktopId($fixture.MainWindowHandle) -eq $desktopId) {
      $fixture.MainWindowHandle
    }
  } 'the fixture on the requested desktop'
  $window = [Windows.Automation.AutomationElement]::FromHandle($handle)
  $null = Wait-MemoCondition { Test-Path -LiteralPath $endpoint -PathType Leaf } 'isolated CLI endpoint'

  $note = Invoke-MemoCli @('create', '--title', 'Memo fixture original', '--content', 'Seed markdown')
  if (-not $note.id) { throw 'CLI create returned no memo ID.' }
  $id = $note.id
  $open = Invoke-MemoCli @('open', '--id', $id, '--mode', 'edit')
  if (-not $open.open -or $open.selectedId -cne $id) { throw 'CLI open did not select the created memo.' }
  $null = Wait-MemoCondition { (Read-MemoField '备忘录标题') -ceq 'Memo fixture original' } 'original title in the editor'
  $updated = 'Memo fixture updated'
  $null = Invoke-MemoCli @('update', '--id', $id, '--title', $updated, '--content', 'Updated markdown')
  $null = Wait-MemoCondition { (Read-MemoField '备忘录标题') -ceq $updated } 'CLI update in the editor'

  $url = 'http://memo-parity.invalid/title'
  $link = "[Memo parity & title](<$url>)"
  $null = Invoke-MemoCli @('links', '--id', $id, '--content', $url)
  if (-not $titleRequest.IsCompleted -or $titleRequest.GetAwaiter().GetResult() -cne "GET $url HTTP/1.1") {
    throw 'The isolated proxy did not receive the memo title request.'
  }
  $null = Wait-MemoCondition { (Read-MemoField '备忘录正文') -like "*$([WildcardPattern]::Escape($link))*" } 'fetched title in the editor'

  $today = (Get-Date).ToString('yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture)
  $match = Invoke-MemoCli @('filter', '--from', $today, '--to', $today)
  if ($match.selectedId -cne $id -or $match.filter.from -ne $today -or $match.filter.to -ne $today) {
    throw 'An inclusive same-day filter excluded the memo or did not report the applied bounds.'
  }
  $null = Wait-MemoCondition { (Read-MemoField '起始日期') -eq $today -and (Read-MemoField '结束日期') -eq $today } 'date input synchronization'
  $miss = Invoke-MemoCli @('filter', '--from', '2000-01-01', '--to', '2000-01-02')
  if ($miss.selectedId) { throw 'The filter kept a memo outside the selected date range.' }
  $null = Invoke-MemoCli @('open', '--id', $id, '--mode', 'edit')

  $imagePath = Join-Path $workspace 'memo-image.png'
  Add-Type -AssemblyName System.Drawing
  $image = [Drawing.Bitmap]::new(160, 100)
  try { $image.SetPixel(15, 15, [Drawing.Color]::Red); $image.Save($imagePath, [Drawing.Imaging.ImageFormat]::Png) }
  finally { $image.Dispose() }
  $null = Invoke-MemoCli @('attachment', 'add', '--id', $id, '--path', $imagePath)
  $gallery = Invoke-MemoCli @('image', 'open', '--id', $id, '--path', $imagePath)
  if ([IO.Path]::GetFileName($gallery.image.path) -ne 'memo-image.png') { throw 'Wrong image opened.' }
  $null = Wait-MemoCondition { Find-MemoControl '当前媒体 memo-image.png' } 'memo attachment in the shared Gallery'
  $zoom = Invoke-MemoCli @('image', 'zoom', '--scale', '200')
  if ([Math]::Abs($zoom.image.scale - 200) -gt 0.01) { throw 'Image zoom did not apply.' }
  $null = Wait-MemoCondition { Find-MemoControl '缩放 200%，重置缩放' } 'zoom in the Gallery controls'
  $pan = Invoke-MemoCli @('image', 'pan', '--left', '27', '--top', '13')
  if ($pan.image.path -cne $gallery.image.path -or $pan.image.scale -ne $zoom.image.scale) { throw 'Panning changed the media or zoom.' }
  $fit = Invoke-MemoCli @('image', 'fit')
  if ([Math]::Abs($fit.image.scale - 100) -gt 0.01) { throw 'Image fit did not reset zoom.' }
  $closed = Invoke-MemoCli @('image', 'close')
  if ($closed.image) { throw 'Gallery did not close.' }

  $null = Wait-MemoCondition { -not (Find-MemoControl '媒体预览') } 'Gallery dismissal'
  $null = Invoke-MemoCli @('open', '--id', $id, '--mode', 'edit')
  Invoke-MemoButton '导出文件'
  $exportPath = Join-Path $workspace "$updated.md"
  try { $null = Wait-MemoCondition { Test-Path -LiteralPath $exportPath -PathType Leaf } 'workspace export' }
  catch {
    $names = $window.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition) |
      ForEach-Object { $_.Current.Name } | Where-Object { $_ -match '导出|错误|无法|备忘录' } | Select-Object -Unique
    $files = Get-ChildItem -LiteralPath $workspace -Force -Name
    throw "Export fixture did not write expected file. UI: $($names -join '|'). Files: $($files -join '|')."
  }
  $export = [IO.File]::ReadAllText($exportPath)
  if (-not $export.Contains('Updated markdown') -or -not $export.Contains($link) -or -not $export.Contains('memo-image.png')) {
    throw 'Export omitted memo text, link title, or image attachment.'
  }
  $null = Invoke-MemoCli @('close')
  Invoke-MemoButton '聊天模式'
  Invoke-MemoButton 'Memo archive fixture'
  $null = Wait-MemoCondition { Find-MemoControl '历史会话草稿' } 'offline archive draft'
  $ownerDirectory = Join-Path $data 'agent-hosts'
  $hostsBefore = @(Get-ChildItem -LiteralPath $ownerDirectory -Name -ErrorAction SilentlyContinue)
  $null = Invoke-MemoCli @('insert', '--id', $id)
  $null = Invoke-MemoCli @('close')
  $null = Wait-MemoCondition {
    $draft = Read-MemoField '历史会话草稿'
    $draft -and $draft.Contains('Updated markdown') -and $draft.Contains($link)
  } 'memo in the unsent draft'
  $hostsAfter = @(Get-ChildItem -LiteralPath $ownerDirectory -Name -ErrorAction SilentlyContinue)
  if ([IO.File]::ReadAllText($archive) -cne $archiveText -or
      ($hostsAfter -join '|') -cne ($hostsBefore -join '|')) {
    throw 'Draft insertion changed the fixture transcript or started a worker.'
  }
  [pscustomobject]@{ Desktop = $BackgroundDesktop; CliWindowSync = 'passed'; Title = 'passed'; DateBounds = 'passed'; Gallery = 'passed (pan command only)'; Export = 'passed'; Draft = 'passed' }
} finally {
  $env:SUPERHIGH_GPUI_FILES_CONTROL = $oldEndpoint
  if ($listener) { $listener.Stop() }
  if ($fixture) {
    $fixture.Refresh()
    if (-not $fixture.HasExited -and $fixture.StartTime -eq $fixtureStarted) {
      # Target only the process created here; no real sessions use its data directory.
      $fixture.Kill()
      if (-not $fixture.WaitForExit(5000)) { throw "GPUI fixture PID $($fixture.Id) did not exit." }
    }
    $fixture.Dispose()
  }
  if ([IO.Directory]::Exists($fixtureRoot)) {
    $resolved = (Resolve-Path -LiteralPath $fixtureRoot).Path
    $temp = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).Path.TrimEnd('\')
    if ((Split-Path -Parent $resolved) -ne $temp -or (Split-Path -Leaf $resolved) -notmatch '^superhigh-memo-parity-[0-9a-f]{32}$') {
      throw "Cannot confirm the cleanup path belongs to this memo fixture: $resolved."
    }
    Remove-Item -LiteralPath $resolved -Recurse -Force
  }
}
