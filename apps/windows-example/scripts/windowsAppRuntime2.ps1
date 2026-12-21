# The installed Windows App Runtime 2.x packages for this user, one per line as "PackageFullName|dependents|holders":
# dependents are the other installed packages (apps, not the runtime's own) that depend on it, holders the processes
# that have its files open (as the Restart Manager reports them, the way the deployment service decides a package is in
# use), but for services.
#
# With -Remove (CI only, on a throwaway runner; needs an elevated Windows PowerShell), it first removes them, for all
# users and from provisioning, in up to three rounds: each round stops the processes that hold a package's files (by
# PID, never a service or a critical system process), then removes the packages that depend on the framework (Main,
# Singleton, DDLM) and then the framework. It then lists what is left. With -DryRun as well, it only prints what it
# would stop and remove.
#
# Only 2.x: the example is built with Windows App SDK 2.x, which cannot run on a 1.x runtime, so only a 2.x runtime could
# stand in for the copy the package carries. Packages that are part of Windows (NonRemovable, such as
# Microsoft.WindowsAppRuntime.CBS.2) are left. Packages are chosen by name, never by what depends on the runtime: some
# of Windows' own apps depend on it too.
param([switch]$Remove, [switch]$DryRun)

$ErrorActionPreference = 'Stop'
$framework = 'Microsoft.WindowsAppRuntime.2'

Add-Type -Namespace NitroUiExample -Name RestartManager -MemberDefinition @'
[StructLayout(LayoutKind.Sequential)] public struct UniqueProcess { public int ProcessId; public System.Runtime.InteropServices.ComTypes.FILETIME StartTime; }
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct ProcessInfo {
  public UniqueProcess Process;
  [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string AppName;
  [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string ServiceShortName;
  public int ApplicationType; public int AppStatus; public int SessionId; [MarshalAs(UnmanagedType.Bool)] public bool Restartable;
}
[DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmStartSession(out int session, int flags, System.Text.StringBuilder key);
[DllImport("rstrtmgr.dll")] static extern int RmEndSession(int session);
[DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmRegisterResources(int session, int fileCount, string[] files, int processCount, IntPtr processes, int serviceCount, string[] services);
[DllImport("rstrtmgr.dll")] static extern int RmGetList(int session, out int needed, ref int count, [In, Out] ProcessInfo[] info, out int reasons);
public static ProcessInfo[] Holders(string[] files) {
  if (files.Length == 0) return new ProcessInfo[0];
  int session; var key = new System.Text.StringBuilder(64);
  int error = RmStartSession(out session, 0, key);
  if (error != 0) throw new Exception("RmStartSession failed: " + error);
  try {
    error = RmRegisterResources(session, files.Length, files, 0, IntPtr.Zero, 0, null);
    if (error != 0) throw new Exception("RmRegisterResources failed: " + error);
    for (int attempt = 0; attempt < 5; attempt++) {
      int needed, count = 0, reasons;
      error = RmGetList(session, out needed, ref count, null, out reasons);
      if (error == 0) return new ProcessInfo[0];
      if (error != 234) throw new Exception("RmGetList failed: " + error);
      var info = new ProcessInfo[needed]; count = needed;
      error = RmGetList(session, out needed, ref count, info, out reasons);
      if (error == 0) { Array.Resize(ref info, count); return info; }
      if (error != 234) throw new Exception("RmGetList failed: " + error);
    }
    throw new Exception("RmGetList kept growing");
  } finally { RmEndSession(session); }
}
'@

# Never stopped: the system's own processes, and this script and what started it.
$critical = 'System', 'Idle', 'Registry', 'smss', 'csrss', 'wininit', 'winlogon', 'services', 'lsass', 'svchost', 'dwm', 'fontdrvhost', 'Memory Compression'
$ancestors = @()
$id = $PID
while ($id -gt 0 -and $ancestors -notcontains $id) {
  $ancestors += $id
  $id = [int](Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue).ParentProcessId
}

function Get-Runtime2 {
  $all = @(Get-AppxPackage)
  $runtime = @($all | Where-Object {
    -not $_.NonRemovable -and (
      $_.Name -eq $framework -or
      $_.Name -eq 'MicrosoftCorporationII.WinAppRuntime.Main.2' -or
      $_.Name -like 'Microsoft.WinAppRuntime.DDLM.2.*' -or
      ($_.Name -eq 'MicrosoftCorporationII.WinAppRuntime.Singleton' -and @($_.Dependencies | Where-Object { $_.Name -eq $framework }).Count -gt 0))
  })
  foreach ($package in $runtime) {
    $dependents = @($all | Where-Object {
      $_.Name -notlike '*WinAppRuntime*' -and @($_.Dependencies | Where-Object { $_.PackageFullName -eq $package.PackageFullName }).Count -gt 0
    } | ForEach-Object { $_.Name } | Sort-Object -Unique)
    $files = @(Get-ChildItem -LiteralPath $package.InstallLocation -Recurse -File -Include *.dll, *.exe -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
    # Services (the deployment service itself has the files open) are reported by the Restart Manager too; only
    # processes count as holders.
    $holders = @([NitroUiExample.RestartManager]::Holders($files) | Where-Object { $_.ServiceShortName -eq '' -and $_.ApplicationType -ne 1000 } | ForEach-Object {
      $process = Get-Process -Id $_.Process.ProcessId -ErrorAction SilentlyContinue
      [pscustomobject]@{ Id = $_.Process.ProcessId; Name = $(if ($null -ne $process) { $process.ProcessName } else { $_.AppName }); Path = $(if ($null -ne $process) { $process.Path } else { '' }) }
    })
    [pscustomobject]@{ Package = $package; Dependents = $dependents; Holders = $holders }
  }
}

if ($Remove) {
  for ($round = 1; $round -le 3; $round++) {
    $found = @(Get-Runtime2)
    if ($found.Count -eq 0) { break }
    "Round ${round}: $($found.Count) Windows App Runtime 2.x package(s) installed"
    foreach ($holder in @($found | ForEach-Object { $_.Holders } | Sort-Object Id -Unique)) {
      if ($critical -contains $holder.Name -or $ancestors -contains $holder.Id) { "  in use by $($holder.Name) ($($holder.Id)), which is not stopped"; continue }
      "  stopping $($holder.Name) ($($holder.Id)) $($holder.Path): it has runtime files open"
      if (-not $DryRun) { Stop-Process -Id $holder.Id -Force -ErrorAction SilentlyContinue }
    }
    if (-not $DryRun) { Start-Sleep -Seconds 2 }
    # The packages that depend on the framework (Main, Singleton, DDLM) first, then the framework itself.
    $names = @($found | Where-Object { -not $_.Package.IsFramework } | ForEach-Object { $_.Package.PackageFullName }) +
      @($found | Where-Object { $_.Package.IsFramework } | ForEach-Object { $_.Package.PackageFullName })
    $provisioned = @()
    try { $provisioned = @(Get-AppxProvisionedPackage -Online | Where-Object { $names -contains $_.PackageName } | ForEach-Object { $_.PackageName }) } catch { Write-Warning "Could not list the provisioned packages (not elevated?): $_" }
    foreach ($name in $provisioned) {
      "  deprovisioning $name"
      if (-not $DryRun) { try { Remove-AppxProvisionedPackage -Online -PackageName $name -ErrorAction Stop | Out-Null } catch { Write-Warning "${name}: $_" } }
    }
    foreach ($name in $names) {
      "  removing $name for all users"
      if (-not $DryRun) { try { Remove-AppxPackage -Package $name -AllUsers -ErrorAction Stop } catch { Write-Warning "${name}: $_" } }
    }
    if ($DryRun) { break }
  }
}

foreach ($entry in @(Get-Runtime2)) {
  "$($entry.Package.PackageFullName)|$($entry.Dependents -join ', ')|$(($entry.Holders | ForEach-Object { "$($_.Name) ($($_.Id))" }) -join ', ')"
}
