param([switch]$Separate)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = Split-Path -Parent $PSScriptRoot
$extension = Join-Path $root 'extension'
$dist = Join-Path $root 'dist'
if (-not (Test-Path -LiteralPath (Join-Path $extension 'manifest.json'))) { throw 'Missing extension manifest.' }
New-Item -ItemType Directory -Path $dist -Force | Out-Null
$version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
$connectorVersion = (Get-Content -LiteralPath (Join-Path $extension 'manifest.json') -Raw | ConvertFrom-Json).version
$fullArchive = Join-Path $dist ("gmail-center-full-v$version.zip")
$sources = @('extension', 'hub', 'scripts', 'tests', 'theme-package', 'examples', 'Start-Center.ps1', 'Start-Center.cmd', 'Start-Web.ps1', 'Start-Web.cmd', 'Start-Phone.cmd', 'Open-Remote.ps1', 'remote-extension', 'deploy', 'Start-MiniPC.ps1', 'package.json', 'README.md', 'WEB.md') | ForEach-Object { Join-Path $root $_ }
Compress-Archive -Path $sources -DestinationPath $fullArchive -Force
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.IO.Compression
$bundle = [System.IO.Compression.ZipFile]::Open($fullArchive, [System.IO.Compression.ZipArchiveMode]::Update)
try {
    foreach ($part in @('bridge.mjs','check.mjs','launch.mjs','phone.js','package.json','package-lock.json')) {
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($bundle, (Join-Path $root "mobile/$part"), "mobile/$part") | Out-Null
    }
} finally { $bundle.Dispose() }
Write-Output "Created full application (no data/secrets): $fullArchive"
if (-not $Separate) { return }
$archive = Join-Path $dist ("gmail-center-connector-v$connectorVersion.zip")
Compress-Archive -Path (Join-Path $extension '*') -DestinationPath $archive -Force
Write-Output "Created: $archive"
$remote = Join-Path $root 'remote-extension'
$remoteVersion = (Get-Content -LiteralPath (Join-Path $remote 'manifest.json') -Raw | ConvertFrom-Json).version
$remoteArchive = Join-Path $dist ("gmail-center-remote-v$remoteVersion.zip")
Compress-Archive -Path (Join-Path $remote '*') -DestinationPath $remoteArchive -Force
Write-Output "Created remote control extension: $remoteArchive"

# The standalone release contains no connector or scheduler. Use an explicit
# allowlist so that an installation's imports and bot credentials stay local.
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.IO.Compression
$webArchive = Join-Path $dist ("gmail-center-web-v$version.zip")
$files = @(
    'hub/web-server.mjs', 'hub/management.mjs', 'hub/family-source.mjs',
    'hub/telegram.mjs', 'hub/subscription-store.mjs', 'hub/subscription-import.mjs', 'hub/subscription-alerts.mjs',
    'hub/public/manage.html', 'hub/public/manage.js', 'hub/public/manage.css',
    'extension/lib/domain.js', 'extension/lib/icons.js', 'extension/styles.css', 'extension/theme.css',
    'examples/subscriptions.csv', 'examples/subscriptions.json', 'Start-Web.ps1', 'Start-Web.cmd', 'WEB.md'
)
$files += Get-ChildItem -LiteralPath (Join-Path $extension 'fonts') -File |
    Where-Object { $_.Name -match '^(theme-font-\d+\.(woff2|ttf)|[a-zA-Z0-9-]+-OFL\.txt)$' } |
    ForEach-Object { 'extension/fonts/' + $_.Name }
$stream = [System.IO.File]::Open($webArchive, [System.IO.FileMode]::Create)
try {
    $zip = [System.IO.Compression.ZipArchive]::new($stream, [System.IO.Compression.ZipArchiveMode]::Create, $true)
    try {
        foreach ($name in $files) {
            $entry = if ($name -eq 'WEB.md') { 'README.md' } else { $name }
            [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, (Join-Path $root $name), $entry) | Out-Null
        }
        $metadata = [ordered]@{
            name = 'gmail-center-web'
            version = $version
            private = $true
            type = 'module'
            engines = @{node = '>=20'}
            scripts = @{start = 'node hub/web-server.mjs --open'}
        }
        $writer = [System.IO.StreamWriter]::new($zip.CreateEntry('package.json').Open(), [Text.UTF8Encoding]::new($false))
        try { $writer.WriteLine(($metadata | ConvertTo-Json -Depth 4)) }
        finally { $writer.Dispose() }
    }
    finally { $zip.Dispose() }
}
finally { $stream.Dispose() }
Write-Output "Created standalone web and Telegram service (no data/secrets): $webArchive"
