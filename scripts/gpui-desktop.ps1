# Shared native-window helpers for GPUI background validation and trial launches.
# Dot-source this file; Desktop is the one-based Windows virtual desktop index.
if (-not ('GpuiDesktop' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class GpuiDesktop {
    [ComImport, Guid("A5CD92FF-29BE-454C-8D04-D82879FB3F1B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IManager {
        [PreserveSig] int IsWindowOnCurrentVirtualDesktop(IntPtr window, out bool current);
        [PreserveSig] int GetWindowDesktopId(IntPtr window, out Guid desktop);
        [PreserveSig] int MoveWindowToDesktop(IntPtr window, ref Guid desktop);
    }
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("kernel32.dll", SetLastError=true)] private static extern IntPtr OpenProcess(uint access, bool inherit, int process);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool result);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll", EntryPoint="SendMessageW")] private static extern IntPtr SendMinimumInfo(IntPtr window, uint message, IntPtr wparam, ref MinMaxInfo info);
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] private struct Point { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] private struct MinMaxInfo { public Point Reserved, MaxSize, MaxPosition, MinTrackSize, MaxTrackSize; }
    public static int[] MinimumSize(IntPtr window) {
        var info = new MinMaxInfo();
        SendMinimumInfo(window, 0x24, IntPtr.Zero, ref info);
        return new[] { info.MinTrackSize.X, info.MinTrackSize.Y };
    }
    private static IManager Manager() {
        return (IManager)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("AA509086-5CA9-4C25-8F95-589D3C07B48A")));
    }
    public static Guid DesktopId(IntPtr window) {
        var manager = Manager();
        try { Guid desktop; Marshal.ThrowExceptionForHR(manager.GetWindowDesktopId(window, out desktop)); return desktop; }
        finally { Marshal.FinalReleaseComObject(manager); }
    }
    public static Rect Bounds(IntPtr window) {
        Rect result;
        if (!GetWindowRect(window, out result)) throw new InvalidOperationException("The GPUI window no longer exists.");
        return result;
    }
    public static bool InJob(int process) {
        var handle = OpenProcess(0x1000, false, process);
        if (handle == IntPtr.Zero) throw new InvalidOperationException("Cannot inspect the GPUI process job.");
        try {
            bool result;
            if (!IsProcessInJob(handle, IntPtr.Zero, out result)) throw new InvalidOperationException("Cannot inspect the GPUI process job.");
            return result;
        } finally { CloseHandle(handle); }
    }
}
'@
}

function Get-GpuiDesktopId([int]$Desktop = 2) {
  $ids = (Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\VirtualDesktops').VirtualDesktopIDs
  if ($Desktop -lt 1 -or $ids.Length -lt $Desktop * 16) { throw "Windows desktop $Desktop does not exist." }
  $start = ($Desktop - 1) * 16
  return [Guid]::new([byte[]]$ids[$start..($start + 15)])
}

function Get-GpuiWindowBitmap([IntPtr]$Window) {
  $bounds = [GpuiDesktop]::Bounds($Window)
  $bitmap = [Drawing.Bitmap]::new($bounds.Right - $bounds.Left, $bounds.Bottom - $bounds.Top)
  $graphics = [Drawing.Graphics]::FromImage($bitmap)
  $dc = $graphics.GetHdc()
  try {
    if (-not [GpuiDesktop]::PrintWindow($Window, $dc, 2)) { throw 'Could not capture the GPUI window without reading desktop 1.' }
  } catch { $bitmap.Dispose(); throw }
  finally { $graphics.ReleaseHdc($dc); $graphics.Dispose() }
  return ,$bitmap
}

function Start-GpuiOnDesktop([int]$Desktop = 2) {
  $shortcut = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Super High GPUI.lnk'
  $link = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
  $entry = $link.TargetPath
  if (-not (Test-Path -LiteralPath $entry)) { throw 'The GPUI shortcut target does not exist.' }
  $desktopId = Get-GpuiDesktopId $Desktop
  if (Get-Process -Name 'superhigh-gpui' -ErrorAction SilentlyContinue | Where-Object Path -eq $entry) {
    throw 'The GPUI preview is already running; its current sessions were preserved.'
  }
  & $entry __launch-desktop $entry $link.WorkingDirectory "--desktop-id=$desktopId" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'The independent GPUI desktop launcher failed.' }
  for ($attempt=0; $attempt -lt 60; $attempt++) {
    $process = Get-Process -Name 'superhigh-gpui' -ErrorAction SilentlyContinue | Where-Object Path -eq $entry
    if ($process -and $process.MainWindowHandle -ne [IntPtr]::Zero -and
        [GpuiDesktop]::DesktopId($process.MainWindowHandle) -eq $desktopId) {
      return [pscustomobject]@{ ProcessId=$process.Id; Entry=$entry; Desktop=$Desktop; DesktopId=$desktopId; InJob=[GpuiDesktop]::InJob($process.Id) }
    }
    Start-Sleep -Milliseconds 100
  }
  throw 'The GPUI shortcut did not open on the selected desktop.'
}
