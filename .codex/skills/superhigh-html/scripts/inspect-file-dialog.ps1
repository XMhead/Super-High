<#
.SYNOPSIS
Inspect a Windows file-open dialog; optionally cancel or submit existing files.
.EXAMPLE
./inspect-file-dialog.ps1 -ProcessId 1234 -ExpectedDirectory '<workspace-absolute-path>' -Cancel
.PARAMETER SelectPathsJson
Non-empty JSON array of absolute paths to existing files. Mutually exclusive with -Cancel.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidateRange(1, 2147483647)][int]$ProcessId,
  [long]$Hwnd = 0,
  [string]$ExpectedDirectory,
  [switch]$Cancel,
  [string]$SelectPathsJson,
  [ValidateRange(1, 30)][int]$TimeoutSeconds = 8
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$result = [ordered]@{ ok = $false; pid = $ProcessId; hwnd = $null; addressName = $null; directory = $null; directoryMatches = $null; cancelled = $false; submittedCount = 0; closed = $false; error = $null }
try {
  $selecting = $PSBoundParameters.ContainsKey('SelectPathsJson')
  if ($Cancel -and $selecting) { throw '-Cancel and -SelectPathsJson are mutually exclusive.' }
  $selectedPaths = @()
  if ($selecting) {
    $parsed = ConvertFrom-Json -InputObject $SelectPathsJson -NoEnumerate
    if ($parsed -isnot [array] -or !$parsed.Count) { throw '-SelectPathsJson must be a non-empty JSON array.' }
    $seenPaths = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($path in $parsed) {
      if ($path -isnot [string] -or ![IO.Path]::IsPathFullyQualified($path)) { throw 'Select paths must be absolute file paths.' }
      $file = Get-Item -LiteralPath $path
      if ($file.PSIsContainer) { throw 'Select paths must refer to existing files.' }
      if ($seenPaths.Add($file.FullName)) { $selectedPaths += $file.FullName }
    }
  }
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  if (!('FileDialogNative' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class FileDialogNative {
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr hwnd, int id);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr hwnd);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder name, int length);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr value, IntPtr control);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr hwnd, uint message, IntPtr value, string text);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int length);
  public static bool IsFileName(IntPtr hwnd) { var name = new StringBuilder(64); GetClassName(hwnd, name, 64); return name.ToString() == "ComboBoxEx32" || name.ToString() == "ComboBox"; }
  public static bool IsOpenButton(IntPtr hwnd) {
    var text = new StringBuilder(128); GetWindowText(hwnd, text, 128);
    var label = text.ToString();
    return IsButton(hwnd) && (label.IndexOf("Open", StringComparison.OrdinalIgnoreCase) >= 0 || label.Contains("\u6253\u5f00") || label.Contains("\u958b\u555f"));
  }
  public static bool SetFileNames(IntPtr hwnd, string text) { return SendMessage(hwnd, 0x000C, IntPtr.Zero, text) != IntPtr.Zero; }
  public static bool IsButton(IntPtr hwnd) { var name = new StringBuilder(64); GetClassName(hwnd, name, 64); return name.ToString() == "Button"; }
}
'@
  }
  $taskProcess = Get-Process -Id $ProcessId
  $started = $taskProcess.StartTime
  $expected = if ($ExpectedDirectory) { [IO.Path]::GetFullPath($ExpectedDirectory).TrimEnd('\', '/') } else { $null }
  $pidCondition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $ProcessId)
  $addressCondition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::AutomationIdProperty, '1001')
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  $dialog = $null
  $cancelHandle = [IntPtr]::Zero
  $fileNameHandle = [IntPtr]::Zero
  $openHandle = [IntPtr]::Zero
  do {
    $windows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $pidCondition)
    $dialogs = @($windows | Where-Object { $_.Current.ClassName -eq '#32770' -and ($Hwnd -eq 0 -or $_.Current.NativeWindowHandle -eq $Hwnd) })
    if ($dialogs.Count -gt 1) { throw 'Multiple native dialogs; select one with -Hwnd.' }
    if ($dialogs.Count -eq 1) {
      $dialog = $dialogs[0]
      $address = $dialog.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $addressCondition)
      if ($address) { $result.addressName = $address.Current.Name }
      if ($address -and $address.Current.Name -match '^[^:]+:\s*(.+)$' -and [IO.Path]::IsPathRooted($Matches[1])) {
        $result.directory = $Matches[1]
        $result.hwnd = $dialog.Current.NativeWindowHandle
      }
      if ($Cancel) {
        # Direct child IDCANCEL: nested file rows may also expose AutomationId=2.
        $candidate = [FileDialogNative]::GetDlgItem([IntPtr]$dialog.Current.NativeWindowHandle, 2)
        if ([FileDialogNative]::IsButton($candidate) -and [FileDialogNative]::IsWindowEnabled($candidate)) { $cancelHandle = $candidate }
      }
      if ($selecting) {
        # Native ComboBoxEx32 does not reliably expose UIAutomation ValuePattern.
        $candidate = [FileDialogNative]::GetDlgItem([IntPtr]$dialog.Current.NativeWindowHandle, 1148)
        $open = [FileDialogNative]::GetDlgItem([IntPtr]$dialog.Current.NativeWindowHandle, 1)
        if ([FileDialogNative]::IsFileName($candidate) -and [FileDialogNative]::IsOpenButton($open) -and [FileDialogNative]::IsWindowEnabled($open)) {
          $fileNameHandle = $candidate
          $openHandle = $open
        }
      }
    }
    if ($result.directory -and (!$Cancel -or $cancelHandle -ne [IntPtr]::Zero) -and (!$selecting -or $openHandle -ne [IntPtr]::Zero)) { break }
    Start-Sleep -Milliseconds 100
  } while ((Get-Date) -lt $deadline)
  if (!$result.directory) {
    if ($dialog) {
      $nodes = $dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
      $result.addressCandidates = @($nodes | Where-Object { $_.Current.Name -match '地址|Address' -or $_.Current.AutomationId -eq '1001' } | Select-Object -First 5 | ForEach-Object { @{ id = $_.Current.AutomationId; type = $_.Current.ControlType.ProgrammaticName; name = $_.Current.Name } })
    }
    throw "No ready native file dialog with a readable address toolbar (process windows: $($windows.Count), dialogs: $($dialogs.Count))."
  }
  if ($expected) { $result.directoryMatches = [string]::Equals([IO.Path]::GetFullPath($result.directory).TrimEnd('\', '/'), $expected, [StringComparison]::OrdinalIgnoreCase) }
  if ($selecting) {
    if ($result.directoryMatches -eq $false) { throw 'Dialog directory does not match -ExpectedDirectory; selection was not submitted.' }
    if ($fileNameHandle -eq [IntPtr]::Zero -or $openHandle -eq [IntPtr]::Zero) { throw 'Native file-name field or Open button is not ready.' }
    if ((Get-Process -Id $ProcessId).StartTime -ne $started -or $dialog.Current.ProcessId -ne $ProcessId) { throw 'Target process identity changed.' }
    $fileNames = ($selectedPaths | ForEach-Object { '"' + $_ + '"' }) -join ' '
    if (![FileDialogNative]::SetFileNames($fileNameHandle, $fileNames)) { throw 'Could not fill the native file-name field.' }
    if (![FileDialogNative]::PostMessage([IntPtr]$result.hwnd, 0x0111, [IntPtr]1, $openHandle)) { throw 'Could not dispatch Open.' }
    $result.submittedCount = $selectedPaths.Count
  }
  if ($Cancel) {
    if ($cancelHandle -eq [IntPtr]::Zero) { throw 'Direct child IDCANCEL button is not ready.' }
    if ((Get-Process -Id $ProcessId).StartTime -ne $started -or $dialog.Current.ProcessId -ne $ProcessId) { throw 'Target process identity changed.' }
    if (![FileDialogNative]::PostMessage([IntPtr]$result.hwnd, 0x0111, [IntPtr]2, $cancelHandle)) { throw 'Could not dispatch IDCANCEL.' }
    $result.cancelled = $true
  }
  if ($Cancel -or $selecting) {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    do {
      $result.closed = ![FileDialogNative]::IsWindow([IntPtr]$result.hwnd)
      if (!$result.closed) { Start-Sleep -Milliseconds 100 }
    } while (!$result.closed -and (Get-Date) -lt $deadline)
    if (!$result.closed) { throw 'The native dialog action was submitted but the selected dialog is still open.' }
  }
  if ($result.directoryMatches -eq $false) { throw 'Dialog directory does not match -ExpectedDirectory.' }
  $result.ok = $true
} catch { $result.error = $_.Exception.Message }
$result | ConvertTo-Json -Compress
if (!$result.ok) { exit 1 }
