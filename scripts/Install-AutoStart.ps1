param([switch]$Remove)
$ErrorActionPreference = 'Stop'
$name = 'GmailCenter'
$root = Split-Path -Parent $PSScriptRoot
$script = Join-Path $root 'Start-MiniPC.ps1'

if ($Remove) {
    Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
    Write-Output "Removed scheduled task $name."
    return
}
if (-not (Test-Path -LiteralPath $script)) { throw "Missing $script" }

# Runs in the signed-in desktop session: the center must be able to open Chrome profiles.
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -WorkingDirectory $root `
    -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
Write-Output "Registered scheduled task $name for $user (runs at sign-in)."
Write-Output "Start now: Start-ScheduledTask -TaskName $name   Remove: .\scripts\Install-AutoStart.ps1 -Remove"
