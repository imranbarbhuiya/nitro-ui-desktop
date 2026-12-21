# The installed Windows App Runtime 2.x packages for this user, one per line as "PackageFullName|dependents", where
# dependents are the other installed packages (apps, not the runtime's own) that depend on it. With -Remove, first
# removes them for all users and from provisioning (CI only, on a throwaway runner; needs an elevated Windows PowerShell),
# best-effort, then lists what is left.
#
# Only 2.x: the example is built with Windows App SDK 2.x, which cannot run on a 1.x runtime, so only a 2.x runtime could
# stand in for the copy the package carries. The 1.x runtimes are left alone: Windows refuses to remove a framework
# package that an installed package depends on, and App Installer (winget) depends on Microsoft.WindowsAppRuntime.1.8.
# Packages that are part of Windows (NonRemovable, such as Microsoft.WindowsAppRuntime.CBS.2) are left too. Packages are
# chosen by name, never by what depends on the runtime: some of Windows' own apps depend on it too.
param([switch]$Remove)

$ErrorActionPreference = 'Stop'
$framework = 'Microsoft.WindowsAppRuntime.2'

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
    [pscustomobject]@{ Package = $package; Dependents = $dependents }
  }
}

if ($Remove) {
  $found = @(Get-Runtime2)
  # The packages that depend on the framework (Main, Singleton, DDLM) first, then the framework itself.
  $names = @($found | Where-Object { -not $_.Package.IsFramework } | ForEach-Object { $_.Package.PackageFullName }) +
    @($found | Where-Object { $_.Package.IsFramework } | ForEach-Object { $_.Package.PackageFullName })
  foreach ($name in @(Get-AppxProvisionedPackage -Online | Where-Object { $names -contains $_.PackageName } | ForEach-Object { $_.PackageName })) {
    try { Remove-AppxProvisionedPackage -Online -PackageName $name -ErrorAction Stop | Out-Null } catch { Write-Warning "${name}: $_" }
  }
  foreach ($name in $names) {
    try { Remove-AppxPackage -Package $name -AllUsers -ErrorAction Stop } catch { Write-Warning "${name}: $_" }
  }
}

foreach ($entry in @(Get-Runtime2)) { "$($entry.Package.PackageFullName)|$($entry.Dependents -join ', ')" }
