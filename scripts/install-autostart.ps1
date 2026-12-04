# Optional: starts the SplitSTL backend automatically when you log in to Windows.
# Run once from PowerShell:   powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1
# Remove it again with:       Unregister-ScheduledTask -TaskName "SplitSTL backend" -Confirm:$false
$root = Split-Path -Parent $PSScriptRoot
$action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument "/c title SplitSTL backend && start-backend.cmd" -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName "SplitSTL backend" -Action $action -Trigger $trigger -Settings $settings -Description "SplitSTL API server + Cloudflare tunnel" -Force | Out-Null
Write-Host "Autostart installed: the SplitSTL backend will start at each logon."
