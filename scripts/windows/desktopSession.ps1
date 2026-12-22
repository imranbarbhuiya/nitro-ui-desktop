# Readies a CI runner's desktop session for the Windows example's self-test, whose input and UI Automation checks need
# the app's window in front and uncovered, and whose Linking checks need Explorer's desktop.
#
# GitHub's windows-11-arm runner showed a "Windows Setup" window over the whole screen and no Explorer: injected input
# was not delivered, the app's window could not come to the front, and UI Automation hit-tested that window. On a later
# run it came up at its user's first sign-in instead: Explorer's "Microsoft account" screen (WWAHost.exe, over an
# Explorer Shell_OOBEProxy window) covered the screen and had the foreground, and Explorer's desktop was not up.
#
# This lists the visible top-level windows and Explorer's state, hides any "Windows Setup" window, starts Explorer if it
# is not running and waits for its desktop. On a GitHub-hosted runner (a disposable machine) it also turns the first
# sign-in screens off for the user, ends WWAHost.exe and hides the Shell_OOBEProxy window until neither comes back,
# restarts Explorer once if its desktop's folder view is still not up, and closes Windows Search's flyout if it is in
# front. Then it lists the windows again and says what, if anything, is over the screen. On the runner it also keeps
# WSL's update prompt from coming over the app (below). It never fails the job: the self-test reports, by name, whatever
# still covers the app. It records when it finished (NITRO_SESSION_READY_AT, for the steps after it).
#
# With -Report (after a self-test) it lists instead the processes started since then, each with its parent and command
# line, and the console and terminal windows on screen: a window that came over the app during the self-test (a
# "Terminal" did, on a later run) is named there with what started it.

param([switch] $Report)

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
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string className, string title);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr window, int index);
  [DllImport("user32.dll")] static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);

  // Escape, down and up, to the foreground window.
  public static void PressEscape() {
    keybd_event(0x1B, 0, 0, UIntPtr.Zero);
    keybd_event(0x1B, 0, 2, UIntPtr.Zero);
  }

  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out int value, int size);

  public static bool IsTopmost(IntPtr window) {
    return (GetWindowLong(window, -20) & 0x8) != 0;
  }

  // Input passes through it (WS_EX_TRANSPARENT), as through overlays that only draw, or it is not shown (cloaked).
  public static bool PassesInput(IntPtr window) {
    int cloaked;
    return (GetWindowLong(window, -20) & 0x20) != 0 || (DwmGetWindowAttribute(window, 14, out cloaked, 4) == 0 && cloaked != 0);
  }

  // Explorer's desktop folder view, in Progman or one of the WorkerW windows behind the desktop.
  public static bool DesktopViewUp() {
    var progman = FindWindow("Progman", null);
    if (progman != IntPtr.Zero && FindWindowEx(progman, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero) return true;
    for (var worker = FindWindowEx(IntPtr.Zero, IntPtr.Zero, "WorkerW", null); worker != IntPtr.Zero; worker = FindWindowEx(IntPtr.Zero, worker, "WorkerW", null)) {
      if (FindWindowEx(worker, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero) return true;
    }
    return false;
  }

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
  Write-Host "WWAHost.exe processes: $(@(Get-Process -Name WWAHost -ErrorAction SilentlyContinue).Count)"
  $shell = [NitroDesktop]::GetShellWindow()
  Write-Host "Shell window: $(if ($shell -eq [IntPtr]::Zero) { 'none' } else { Format-Window ([NitroDesktop]::Describe($shell)) })"
  Write-Host "Desktop folder view: $(if ([NitroDesktop]::DesktopViewUp()) { 'up' } else { 'none' })"
  $foreground = [NitroDesktop]::GetForegroundWindow()
  Write-Host "Foreground: $(if ($foreground -eq [IntPtr]::Zero) { 'none' } else { Format-Window ([NitroDesktop]::Describe($foreground)) })"
  Write-Host 'Visible top-level windows, front to back:'
  foreach ($window in [NitroDesktop]::Visible()) {
    Write-Host "  $(Format-Window $window)$(if ([NitroDesktop]::IsTopmost($window.Handle)) { ', topmost' })"
  }
}

# Windows that would stay over the app's window once it comes to the front, or keep the foreground: topmost ones and
# ones as large as the screen (the foreground window included, which may not be listed as visible), other than
# Explorer's desktop and taskbar and windows input passes through.
function Get-Covering {
  Add-Type -AssemblyName System.Windows.Forms
  $screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $windows = @([NitroDesktop]::Visible())
  $foreground = [NitroDesktop]::GetForegroundWindow()
  if ($foreground -ne [IntPtr]::Zero -and -not ($windows | Where-Object { $_.Handle -eq $foreground })) {
    $windows += [NitroDesktop]::Describe($foreground)
  }
  foreach ($window in $windows) {
    $rect = $window.Rect
    $width = $rect.Right - $rect.Left
    $height = $rect.Bottom - $rect.Top
    if ($width -le 0 -or $height -le 0) { continue }
    if ($window.Class -in @('Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'EdgeUiInputTopWndClass')) { continue }
    if ([NitroDesktop]::PassesInput($window.Handle)) { continue }
    $fullScreen = $width -ge $screen.Width -and $height -ge $screen.Height
    if ($fullScreen -or [NitroDesktop]::IsTopmost($window.Handle)) { $window }
  }
}

# The first sign-in's screens: WWAHost.exe shows "Microsoft account" over an Explorer Shell_OOBEProxy window. Returns
# whether any was there.
function Remove-FirstSignInScreens {
  $found = $false
  foreach ($process in @(Get-Process -Name WWAHost -ErrorAction SilentlyContinue)) {
    Write-Host "Ending WWAHost.exe (pid $($process.Id), window `"$($process.MainWindowTitle)`")"
    Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
    $found = $true
  }
  foreach ($window in [NitroDesktop]::Visible() | Where-Object { $_.Class -eq 'Shell_OOBEProxy' }) {
    Write-Host "Hiding $(Format-Window $window)"
    [void] [NitroDesktop]::ShowWindow($window.Handle, 0)
    $found = $true
  }
  $found
}

# Ends them until neither has come back for 3 s, for at most 30 s.
function Clear-FirstSignIn {
  $quiet = 0
  $deadline = (Get-Date).AddSeconds(30)
  while ($quiet -lt 3 -and (Get-Date) -lt $deadline) {
    if (Remove-FirstSignInScreens) { $quiet = 0 } else { $quiet++ }
    Start-Sleep -Seconds 1
  }
  Write-Host "First sign-in screens: $(if ($quiet -ge 3) { 'gone' } else { 'still coming back after 30 s' })"
}

# Windows Search's flyout (SearchHost.exe) is the foreground window once the first sign-in's screens are gone, on the
# windows-11-arm image, and the app's first touch then landed twice or not at all. Escape closes it, as it does for a
# user; ending SearchHost.exe instead only had Windows start it again and bring up the Start menu over the app.
function Close-SearchFlyout {
  for ($attempt = 1; $attempt -le 3; $attempt++) {
    $foreground = [NitroDesktop]::GetForegroundWindow()
    if ($foreground -eq [IntPtr]::Zero) { return }
    $window = [NitroDesktop]::Describe($foreground)
    if ((Get-ProcessName $window.Process) -ne 'SearchHost.exe') { return }
    Write-Host "Pressing Escape to close $(Format-Window $window)"
    [NitroDesktop]::PressEscape()
    Start-Sleep -Milliseconds 750
  }
  Write-Host 'Windows Search: still in front after three presses of Escape'
}

# The windows-11-arm image starts `wsl.exe --update --confirm --prompt-before-exit` at sign-in and again every three
# minutes or so, from a launcher that exits at once. Its console (Windows Terminal, which svchost.exe starts for it with
# -Embedding) comes over the app and takes the foreground mid-check. The job does not use WSL: wsl.exe is kept from
# starting at all (an Image File Execution Options debugger that does not exist, so starting it fails at once and shows
# nothing), any scheduled task that runs it is listed and turned off, and the prompt already up is closed.
function Stop-WslUpdatePrompt {
  $options = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Image File Execution Options\wsl.exe'
  if (-not (Test-Path $options)) { New-Item -Path $options | Out-Null }
  New-ItemProperty -Path $options -Name Debugger -Value (Join-Path $env:WINDIR 'no-wsl-in-this-job.exe') -PropertyType String -Force | Out-Null
  Write-Host 'wsl.exe: kept from starting for the rest of the job'
  try {
    foreach ($task in @(Get-ScheduledTask -ErrorAction Stop | Where-Object { @($_.Actions | Where-Object { "$($_.Execute) $($_.Arguments)" -match 'wsl' }).Count -gt 0 })) {
      Write-Host "Turning off scheduled task $($task.TaskPath)$($task.TaskName): $(@($task.Actions | ForEach-Object { "$($_.Execute) $($_.Arguments)" }) -join '; ')"
      Disable-ScheduledTask -InputObject $task -ErrorAction SilentlyContinue | Out-Null
    }
  } catch {
    Write-Host "Scheduled tasks could not be listed: $($_.Exception.Message)"
  }
  foreach ($process in @(Get-CimInstance Win32_Process -Filter "Name = 'wsl.exe'")) {
    Write-Host "Ending wsl.exe (pid $($process.ProcessId)): $($process.CommandLine)"
    Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
  }
  # Windows Terminal keeps a tab whose program was ended, showing its exit code: the terminal hosting the prompt goes too.
  foreach ($window in [NitroDesktop]::Visible() | Where-Object { $_.Title -match '\\wsl\.exe$' }) {
    Write-Host "Closing $(Format-Window $window)"
    Stop-Process -Id $window.Process -Force -ErrorAction SilentlyContinue
  }
  Start-Sleep -Seconds 1
  $left = @([NitroDesktop]::Visible() | Where-Object { $_.Title -match '\\wsl\.exe$' })
  Write-Host "WSL's update prompt: $(if ($left.Count -eq 0) { 'gone' } else { 'still up: ' + (($left | ForEach-Object { Format-Window $_ }) -join '; ') })"
}

function Wait-DesktopView([int] $seconds) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline -and -not [NitroDesktop]::DesktopViewUp()) {
    Start-Sleep -Milliseconds 500
  }
  [NitroDesktop]::DesktopViewUp()
}

if ($Report) {
  $since = if ($env:NITRO_SESSION_READY_AT) { [datetime]::Parse($env:NITRO_SESSION_READY_AT, $null, [System.Globalization.DateTimeStyles]::RoundtripKind) } else { (Get-Date).AddMinutes(-30) }
  Write-Host "Processes started since $($since.ToString('o')), oldest first:"
  $all = @(Get-CimInstance Win32_Process)
  $names = @{}
  foreach ($process in $all) { $names[[int] $process.ProcessId] = $process.Name }
  foreach ($process in $all | Where-Object { $_.CreationDate -and $_.CreationDate.ToUniversalTime() -ge $since.ToUniversalTime() } | Sort-Object CreationDate) {
    $parent = if ($names.ContainsKey([int] $process.ParentProcessId)) { $names[[int] $process.ParentProcessId] } else { 'exited' }
    Write-Host "  $($process.CreationDate.ToUniversalTime().ToString('HH:mm:ss.fff'))Z $($process.Name) (pid $($process.ProcessId)), parent $parent (pid $($process.ParentProcessId)): $($process.CommandLine)"
  }
  Write-Host 'Console and terminal windows:'
  foreach ($window in [NitroDesktop]::Visible() | Where-Object { $_.Class -in @('ConsoleWindowClass', 'CASCADIA_HOSTING_WINDOW_CLASS') }) {
    Write-Host "  $(Format-Window $window)"
  }
  exit 0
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

# Machine-wide changes (wsl.exe kept from starting, scheduled tasks turned off) and the user's settings below last past
# the job: only on GitHub's own runners, whose machine is thrown away after it, never on a self-hosted runner or a PC.
if ($env:GITHUB_ACTIONS -eq 'true' -and $env:RUNNER_ENVIRONMENT -eq 'github-hosted') {
  # The user's "finish setting up your device" and welcome screens, off: they come back at sign-in and after updates.
  Write-Host 'Turning the first sign-in and welcome screens off for this user'
  $engagement = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\UserProfileEngagement'
  if (-not (Test-Path $engagement)) { New-Item -Path $engagement | Out-Null }
  New-ItemProperty -Path $engagement -Name ScoobeSystemSettingEnabled -Value 0 -PropertyType DWord -Force | Out-Null
  $content = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'
  if (-not (Test-Path $content)) { New-Item -Path $content | Out-Null }
  foreach ($name in @('SubscribedContent-310093Enabled', 'SoftLandingEnabled')) {
    New-ItemProperty -Path $content -Name $name -Value 0 -PropertyType DWord -Force | Out-Null
  }
  Clear-FirstSignIn
  Stop-WslUpdatePrompt
  if (-not (Wait-DesktopView 15)) {
    # Explorer started its desktop behind the setup screens and did not finish it: a new Explorer does.
    Write-Host 'Restarting Explorer: its desktop folder view is not up'
    foreach ($process in @(Get-Process -Name explorer -ErrorAction SilentlyContinue)) {
      Write-Host "Ending explorer.exe (pid $($process.Id))"
      Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Seconds 2
    # Windows starts the shell again by itself; if it did not, start it.
    if (-not (Get-Process -Name explorer -ErrorAction SilentlyContinue)) {
      Start-Process -FilePath (Join-Path $env:WINDIR 'explorer.exe')
    }
    Write-Host "Desktop folder view: $(if (Wait-DesktopView 60) { 'up' } else { 'not up after 60 s' })"
    Clear-FirstSignIn
  }
  Close-SearchFlyout
}

Show-Session 'After'
$covering = @(Get-Covering)
if ($covering.Count -eq 0) {
  Write-Host 'Over the screen: nothing (no topmost or full-screen window but the desktop, the taskbar and windows input passes through)'
} else {
  Write-Host 'Over the screen:'
  foreach ($window in $covering) { Write-Host "  $(Format-Window $window)" }
}
if ($env:GITHUB_ENV) {
  "NITRO_SESSION_READY_AT=$((Get-Date).ToUniversalTime().ToString('o'))" | Out-File -FilePath $env:GITHUB_ENV -Append -Encoding utf8
}
exit 0
