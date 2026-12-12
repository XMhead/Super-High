param([Parameter(Mandatory)][long]$Hwnd, [Parameter(Mandatory)][int]$ProcessId, [Parameter(Mandatory)][int]$Key)

$ErrorActionPreference = 'Stop'
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class PreviewKey {
    private delegate bool EnumChild(IntPtr hwnd, IntPtr data);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr root, EnumChild callback, IntPtr data);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool IsChild(IntPtr root, IntPtr hwnd);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint process);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr hwnd, StringBuilder name, int length);
    [DllImport("user32.dll")] private static extern uint MapVirtualKey(uint code, uint mode);
    [DllImport("user32.dll", SetLastError = true)] private static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr wparam, IntPtr lparam);

    public static void Send(IntPtr root, uint expectedProcess, int key) {
        uint process;
        if (GetWindowThreadProcessId(root, out process) == 0 || process != expectedProcess || GetAncestor(root, 2) != root)
            throw new InvalidOperationException("The target is not the fixture's top-level window.");
        var candidates = new List<IntPtr>();
        EnumChildWindows(root, (hwnd, data) => {
            var name = new StringBuilder(128);
            GetClassName(hwnd, name, name.Capacity);
            if (IsWindowVisible(hwnd) && name.ToString() == "Chrome_RenderWidgetHostHWND") candidates.Add(hwnd);
            return true;
        }, IntPtr.Zero);
        if (candidates.Count != 1 || !IsChild(root, candidates[0]))
            throw new InvalidOperationException("Expected a single visible renderer in the fixture window. Found " + candidates.Count + ".");
        uint flags = 1 | (MapVirtualKey((uint)key, 0) << 16);
        if (key == 37 || key == 39) flags |= 1u << 24;
        var target = candidates[0];
        var foreground = GetForegroundWindow();
        if (!PostMessage(target, 0x100, (IntPtr)key, (IntPtr)(long)flags) ||
            !PostMessage(target, 0x101, (IntPtr)key, (IntPtr)(long)(flags | 0xc0000000u)))
            throw new InvalidOperationException("The fixture renderer rejected its window input.");
        if (GetForegroundWindow() != foreground)
            throw new InvalidOperationException("Foreground window changed during targeted key delivery.");
    }
}
"@
[PreviewKey]::Send([IntPtr]$Hwnd, [uint32]$ProcessId, $Key)
