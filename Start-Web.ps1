$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Error 'Node.js 20+ is required. Install Node.js and run this script again.'
    exit 1
}
node (Join-Path $PSScriptRoot 'hub\web-server.mjs') --open
