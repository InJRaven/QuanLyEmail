$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Error 'Node.js 20+ is required. Install Node.js and run this script again.'
    exit 1
}
$dataDir = if ($env:GMAIL_CENTER_DATA_DIR) { $env:GMAIL_CENTER_DATA_DIR } else { Join-Path $PSScriptRoot 'data' }
$backupDir = if ($env:GMAIL_CENTER_BACKUP_DIR) { $env:GMAIL_CENTER_BACKUP_DIR } else { Join-Path $PSScriptRoot 'backups' }
New-Item -ItemType Directory -Path $dataDir, $backupDir -Force | Out-Null
$log = Join-Path $dataDir 'minipc.log'
$server = Join-Path $PSScriptRoot 'hub\server.mjs'

function Write-Log($text) { Add-Content -LiteralPath $log -Encoding UTF8 -Value "[$(Get-Date -Format s)] $text" }

# One dated copy of the data folder per day; keep the newest 30.
function Backup-Data {
    $target = Join-Path $backupDir ('data-' + (Get-Date -Format 'yyyy-MM-dd'))
    if (Test-Path -LiteralPath $target) { return }
    try {
        Copy-Item -LiteralPath $dataDir -Destination $target -Recurse -Force -Exclude 'minipc.log'
        Get-ChildItem -LiteralPath $backupDir -Directory -Filter 'data-*' | Sort-Object Name -Descending |
            Select-Object -Skip 30 | Remove-Item -Recurse -Force -Confirm:$false
        Write-Log "Backup created: $target"
    } catch { Write-Log "Backup failed: $($_.Exception.Message)" }
}

# Keep the center (and the web/Telegram bot it starts) running: restart after any exit.
while ($true) {
    Backup-Data
    Write-Log 'Starting Gmail Center'
    $job = Start-Process -FilePath 'node' -ArgumentList "`"$server`"" -NoNewWindow -PassThru `
        -RedirectStandardOutput "$log.out" -RedirectStandardError "$log.err"
    $null = $job.Handle # Keep the handle so ExitCode is available after exit.
    # Wake at least once an hour for the daily backup; exit is noticed immediately.
    while (-not $job.WaitForExit(3600000)) { Backup-Data }
    foreach ($stream in "$log.out", "$log.err") {
        if (Test-Path -LiteralPath $stream) { Get-Content -LiteralPath $stream -Encoding UTF8 | Add-Content -LiteralPath $log -Encoding UTF8 }
    }
    Write-Log "Exited with code $($job.ExitCode). Restarting in 10 seconds."
    Start-Sleep -Seconds 10
}
