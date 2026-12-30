# Captures the app's four Windows screens in light and dark mode, for the website.
#
#   bun run windows:build:release
#   powershell -ExecutionPolicy Bypass -File scripts\captures-windows.ps1 -Out C:\captures
#
# Then, on any computer: `bun scripts/captures.ts <dir> --windows` in site/. Needs a signed-in desktop session. The
# window can stay behind others: Windows prints it. The images are 1x at 100% display scale.
param([Parameter(Mandatory)][string]$Out)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing, UIAutomationClient, UIAutomationTypes
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class Native {
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr window);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out Rect value, int size);
}
'@
[Native]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null # per monitor, version 2

$exe = Join-Path $PSScriptRoot '..\windows\build\Release\NitroUIDesktopLab.exe'
if (-not (Test-Path $exe)) { throw "$exe doesn't exist. Run ``bun run windows:build:release`` first." }
New-Item -ItemType Directory -Force $Out | Out-Null

# The sidebar's buttons and the appearance segments, which are toggle buttons, by their accessible names.
$screens = [ordered]@{ inbox = 'Inbox 100k'; 'liquid-glass' = 'Glass'; composer = 'Composer'; desktop = 'Desktop' }
$themes = [ordered]@{ light = 'Light'; dark = 'Dark' }

function Get-Button($root, $name, $pattern) {
  $element = [Windows.Automation.AutomationElement]
  $condition = New-Object Windows.Automation.AndCondition (
    (New-Object Windows.Automation.PropertyCondition ($element::NameProperty, $name)),
    (New-Object Windows.Automation.PropertyCondition ($element::ControlTypeProperty, [Windows.Automation.ControlType]::Button)))
  $button = $root.FindFirst('Descendants', $condition)
  if (-not $button) { throw "The window has no '$name' button." }
  $button.GetCurrentPattern($pattern::Pattern)
}

function Save-Window($window, $file) {
  $outer = New-Object Native+Rect
  $frame = New-Object Native+Rect
  [Native]::GetWindowRect($window, [ref]$outer) | Out-Null
  [Native]::DwmGetWindowAttribute($window, 9, [ref]$frame, 16) | Out-Null # DWMWA_EXTENDED_FRAME_BOUNDS

  $printed = New-Object Drawing.Bitmap ($outer.Right - $outer.Left), ($outer.Bottom - $outer.Top)
  $graphics = [Drawing.Graphics]::FromImage($printed)
  $dc = $graphics.GetHdc()
  $ok = [Native]::PrintWindow($window, $dc, 2) # PW_RENDERFULLCONTENT, which WinUI needs
  $graphics.ReleaseHdc($dc)
  $graphics.Dispose()
  if (-not $ok) { throw "Windows couldn't print the window for $file." }

  # PrintWindow leaves out what the compositor adds: it draws the 1px border black and the corners square.
  $width = $frame.Right - $frame.Left - 2
  $height = $frame.Bottom - $frame.Top - 2
  $diameter = 16 * [Native]::GetDpiForWindow($window) / 96
  $corners = New-Object Drawing.Drawing2D.GraphicsPath
  $corners.AddArc(0, 0, $diameter, $diameter, 180, 90)
  $corners.AddArc($width - $diameter, 0, $diameter, $diameter, 270, 90)
  $corners.AddArc($width - $diameter, $height - $diameter, $diameter, $diameter, 0, 90)
  $corners.AddArc(0, $height - $diameter, $diameter, $diameter, 90, 90)
  $corners.CloseFigure()
  $brush = New-Object Drawing.TextureBrush $printed
  $brush.TranslateTransform($outer.Left - $frame.Left - 1, $outer.Top - $frame.Top - 1)
  $image = New-Object Drawing.Bitmap $width, $height
  $graphics = [Drawing.Graphics]::FromImage($image)
  $graphics.SmoothingMode = 'AntiAlias'
  $graphics.PixelOffsetMode = 'Half'
  $graphics.FillPath($brush, $corners)
  $graphics.Dispose()
  $image.Save($file, [Drawing.Imaging.ImageFormat]::Png)
  $brush.Dispose(); $image.Dispose(); $printed.Dispose()
  "$file ${width}x$height"
}

$env:NITRO_TEST_SCRIPT = '1000 resize 1200x770' # 1200x800 with the title bar
$app = Start-Process $exe -PassThru
try {
  for ($i = 0; $i -lt 60 -and $app.MainWindowHandle -eq 0; $i++) { Start-Sleep -Milliseconds 250; $app.Refresh() }
  $window = $app.MainWindowHandle
  if ($window -eq 0) { throw 'The app opened no window.' }
  Start-Sleep 3
  $root = [Windows.Automation.AutomationElement]::FromHandle($window)
  foreach ($theme in $themes.Keys) {
    (Get-Button $root $themes[$theme] ([Windows.Automation.TogglePattern])).Toggle()
    foreach ($screen in $screens.Keys) {
      (Get-Button $root $screens[$screen] ([Windows.Automation.InvokePattern])).Invoke()
      Start-Sleep -Milliseconds 1500
      Save-Window $window (Join-Path $Out "screen-$screen-$theme.png")
    }
  }
} finally {
  if (-not $app.HasExited) {
    $app.CloseMainWindow() | Out-Null
    if (-not $app.WaitForExit(5000)) { $app.Kill() }
  }
}

$system = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
$release = if ([int]$system.CurrentBuild -ge 22000) { 'Windows 11' } else { 'Windows 10' }
$info = @{ windows = "$release $($system.DisplayVersion)"; capturedAt = (Get-Date -Format 'yyyy-MM-dd') } | ConvertTo-Json
[IO.File]::WriteAllText((Join-Path $Out 'capture-info.json'), $info)
