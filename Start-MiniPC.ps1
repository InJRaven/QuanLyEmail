$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Error 'Node.js 20+ is required. Install Node.js and run this script again.'
    exit 1
}
$dataDir = if ($env:GMAIL_CENTER_DATA_DIR) { $env:GMAIL_CENTER_DATA_DIR } else { Join-Path $PSScriptRoot 'data' }
New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
$log = Join-Path $dataDir 'minipc.log'
$server = Join-Path $PSScriptRoot 'hub\server.mjs'

# Keep the center (and the web/Telegram bot it starts) running: restart after any exit.
while ($true) {
    Add-Content -LiteralPath $log -Encoding UTF8 -Value "[$(Get-Date -Format s)] Starting Gmail Center"
    cmd /c "node `"$server`" >> `"$log`" 2>&1"
    Add-Content -LiteralPath $log -Encoding UTF8 -Value "[$(Get-Date -Format s)] Exited with code $LASTEXITCODE. Restarting in 10 seconds."
    Write-Host "Gmail Center exited (code $LASTEXITCODE). Restarting in 10 seconds... Close this window to stop."
    Start-Sleep -Seconds 10
}
