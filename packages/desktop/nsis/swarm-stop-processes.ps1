# Swarm Windows installer helper (1.3.5, W-UPG-1). Embedded by nsis/installer.nsh into the installer and the
# uninstaller and run with stock Windows PowerShell 5.1 (`-ExecutionPolicy Bypass -File`).
#
# It touches ONLY processes whose executable file lies inside the Swarm install folder: Swarm.exe (window, GPU,
# utility and crashpad processes), the bundled swarm-cli\swarm.exe (sidecar tools and the `swarm` / `datum-studio`
# commands other programs start), rg.exe, the DATUM runtime and anything else shipped there. A process with the same
# name elsewhere on the PC never matches, because the match is on the full path, never on the image name.
#
# Input (environment, so no path is ever quoted into a command line):
#   SWARM_NSIS_INSTDIR    the install folder, e.g. C:\Users\<user>\AppData\Local\Programs\Swarm
#   SWARM_NSIS_SELF_PID   the pid of the calling installer/uninstaller, never stopped
# -Mode check  only reports; -Mode stop  closes windows first, waits, then force-stops what is left, by pid.
# Exit code: 0 nothing of Swarm is running, 1 something still runs, 2 bad input or PowerShell/WMI error.
param(
  [ValidateSet('check', 'stop')][string]$Mode = 'stop',
  [int]$GraceSeconds = 8,
  [int]$ForceSeconds = 6
)
$ErrorActionPreference = 'Stop'
try {
  $dir = $env:SWARM_NSIS_INSTDIR
  if ([string]::IsNullOrWhiteSpace($dir)) { exit 2 }
  # Trailing backslash: "...\Programs\Swarm\" never matches "...\Programs\Swarm Dev\".
  $prefix = $dir.TrimEnd('\') + '\'
  $self = 0
  [void][int]::TryParse("$env:SWARM_NSIS_SELF_PID", [ref]$self)

  function Get-SwarmProcess {
    @(Get-CimInstance -ClassName Win32_Process | Where-Object {
        $_.ExecutablePath -and
        $_.ProcessId -ne $self -and
        $_.ProcessId -ne $PID -and
        $_.ExecutablePath.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)
      })
  }

  $found = Get-SwarmProcess
  if ($Mode -eq 'check') { if ($found.Count -gt 0) { exit 1 } else { exit 0 } }
  if ($found.Count -eq 0) { exit 0 }

  # 1. Graceful: ask each Swarm window to close, so the app runs its own quit (sidecar and Studio host stop).
  foreach ($item in $found) {
    $p = Get-Process -Id ([int]$item.ProcessId) -ErrorAction SilentlyContinue
    if ($p -and $p.MainWindowHandle -ne [IntPtr]::Zero) { [void]$p.CloseMainWindow() }
  }
  $deadline = (Get-Date).AddSeconds($GraceSeconds)
  while ((Get-SwarmProcess).Count -gt 0 -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 250 }

  # 2. Forceful, by pid. The list is read again each round, so a pid is stopped only while it still points into the
  #    install folder (no pid-reuse accident) and a child started meanwhile is caught too.
  $deadline = (Get-Date).AddSeconds($ForceSeconds)
  do {
    foreach ($item in Get-SwarmProcess) {
      Stop-Process -Id ([int]$item.ProcessId) -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Milliseconds 300
  } while ((Get-SwarmProcess).Count -gt 0 -and (Get-Date) -lt $deadline)

  if ((Get-SwarmProcess).Count -gt 0) { exit 1 }
  exit 0
} catch {
  exit 2
}
