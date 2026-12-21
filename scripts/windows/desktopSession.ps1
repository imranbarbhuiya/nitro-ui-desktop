# Readies a CI runner's desktop session for the Windows example's self-test, whose input and UI Automation checks need
# the app's window in front and uncovered, and whose Linking checks need Explorer's desktop.
#
# GitHub's windows-11-arm runner showed a "Windows Setup" window over the whole screen and no Explorer: injected input
# was not delivered, the app's window could not come to the front, and UI Automation hit-tested that window. This lists
# the visible top-level windows and Explorer's state, hides any "Windows Setup" window, starts Explorer if it is not
# running and waits for its desktop, then lists them again. It never fails the job: the self-test reports, by name,
# whatever still covers the app.

$ErrorActionPreference = 'Continue'

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class NitroDesktop {
  public delegate bool EnumProc(IntPtr window, IntPtr parameter);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr parameter);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int length);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int length);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out RECT rect);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int command);
  [DllImport("user32.dll")] public static extern IntPtr GetShellWindow();
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string className, string title);

  public class Window {
    public IntPtr Handle;
    public string Title;
    public string Class;
    public uint Process;
    public RECT Rect;
  }

  public static Window Describe(IntPtr handle) {
    var title = new StringBuilder(256);
    var name = new StringBuilder(256);
    GetWindowText(handle, title, title.Capacity);
    GetClassName(handle, name, name.Capacity);
    uint process;
    GetWindowThreadProcessId(handle, out process);
    RECT rect;
    GetWindowRect(handle, out rect);
    return new Window { Handle = handle, Title = title.ToString(), Class = name.ToString(), Process = process, Rect = rect };
  }

  public static List<Window> Visible() {
    var result = new List<Window>();
    EnumWindows((handle, parameter) => {
      if (IsWindowVisible(handle)) result.Add(Describe(handle));
      return true;
    }, IntPtr.Zero);
    return result;
  }
}
'@

function Get-ProcessName([uint32] $id) {
  $process = Get-Process -Id $id -ErrorAction SilentlyContinue
  if ($process) { "$($process.ProcessName).exe" } else { "pid $id" }
}

function Format-Window($window) {
  $rect = $window.Rect
  "`"$($window.Title)`" class $($window.Class), $(Get-ProcessName $window.Process), at $($rect.Left),$($rect.Top) $($rect.Right - $rect.Left)x$($rect.Bottom - $rect.Top)"
}

function Show-Session([string] $when) {
  Write-Host "---- $when"
  $explorer = @(Get-Process -Name explorer -ErrorAction SilentlyContinue)
  Write-Host "Explorer processes: $($explorer.Count)"
  $shell = [NitroDesktop]::GetShellWindow()
  Write-Host "Shell window: $(if ($shell -eq [IntPtr]::Zero) { 'none' } else { Format-Window ([NitroDesktop]::Describe($shell)) })"
  $foreground = [NitroDesktop]::GetForegroundWindow()
  Write-Host "Foreground: $(if ($foreground -eq [IntPtr]::Zero) { 'none' } else { Format-Window ([NitroDesktop]::Describe($foreground)) })"
  Write-Host 'Visible top-level windows, front to back:'
  foreach ($window in [NitroDesktop]::Visible()) {
    Write-Host "  $(Format-Window $window)"
  }
}

Show-Session 'Before'

foreach ($window in [NitroDesktop]::Visible() | Where-Object { $_.Title -eq 'Windows Setup' }) {
  Write-Host "Hiding $(Format-Window $window)"
  [void] [NitroDesktop]::ShowWindow($window.Handle, 0)
}

if (-not (Get-Process -Name explorer -ErrorAction SilentlyContinue)) {
  Write-Host 'Starting Explorer'
  Start-Process -FilePath (Join-Path $env:WINDIR 'explorer.exe')
  $deadline = (Get-Date).AddSeconds(60)
  while ((Get-Date) -lt $deadline -and [NitroDesktop]::FindWindow('Shell_TrayWnd', $null) -eq [IntPtr]::Zero) {
    Start-Sleep -Milliseconds 500
  }
  Write-Host "Taskbar: $(if ([NitroDesktop]::FindWindow('Shell_TrayWnd', $null) -eq [IntPtr]::Zero) { 'not up after 60 s' } else { 'up' })"
  # Explorer's first start in a session shows its own windows for a moment.
  Start-Sleep -Seconds 5
}

Show-Session 'After'
exit 0
