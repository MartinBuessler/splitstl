# Keeps the SplitSTL backend running: a scheduled task that starts the launcher at logon and tries again every
# 5 minutes (the launcher exits at once when one already runs, or when stop-backend.cmd stopped it on purpose).
# Run as ADMINISTRATOR, it also starts at boot, before anyone logs in (after a Windows Update restart), as your user
# without a stored password ("S4U"). Without admin rights, logon + every 5 minutes only.
#   powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1
# Remove it with:   Unregister-ScheduledTask -TaskName "SplitSTL backend" -Confirm:$false
# The launcher runs without a window: its logs are data\logs\launcher.log and server.log.
$root = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node -ErrorAction Stop).Source
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

# conhost --headless: a console the launcher and its children share, with no window to close by mistake.
$action = New-ScheduledTaskAction -Execute "$env:WINDIR\System32\conhost.exe" -Argument "--headless `"$node`" scripts\launch.mjs" -WorkingDirectory $root
$triggers = @(
  (New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"),
  (New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 5) -RepetitionDuration (New-TimeSpan -Days 3650))
)
if ($admin) {
  $triggers += New-ScheduledTaskTrigger -AtStartup
  $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType S4U -RunLevel Limited
} else {
  $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
}
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -MultipleInstances IgnoreNew -StartWhenAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName "SplitSTL backend" -Action $action -Trigger $triggers -Principal $principal -Settings $settings `
  -Description "SplitSTL API server + Cloudflare tunnel (scripts\launch.mjs). Stop: stop-backend.cmd. Start again: start-backend.cmd." -Force | Out-Null
if ($admin) {
  Write-Host "Installed: the SplitSTL backend starts at boot (no logon needed), at logon, and is checked every 5 minutes."
} else {
  Write-Host "Installed: the SplitSTL backend starts at logon and is checked every 5 minutes."
  Write-Host "To also start it at boot (after Windows Update restarts), run this script again from an administrator PowerShell."
}
