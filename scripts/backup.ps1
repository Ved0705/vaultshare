# Back up the PostgreSQL database and private storage into one timestamped archive.
# Never prints connection strings, keys or file contents.
$ErrorActionPreference = 'Stop'
if (-not $env:DATABASE_URL) { throw 'DATABASE_URL is required' }
if (-not $env:STORAGE_PATH) { throw 'STORAGE_PATH is required' }
$keepText = if ($env:BACKUP_KEEP_LAST) { $env:BACKUP_KEEP_LAST } else { '30' }
if ($keepText -notmatch '^[1-9][0-9]*$') { throw 'BACKUP_KEEP_LAST must be a positive integer' }
$keep = [int]$keepText
if (-not (Test-Path -LiteralPath $env:STORAGE_PATH -PathType Container)) { throw 'Storage directory does not exist' }
$pgDump = if ($env:PG_BIN_DIR) { Join-Path $env:PG_BIN_DIR 'pg_dump' } else { 'pg_dump' }

$backupRoot = if ($env:BACKUP_DIR) { $env:BACKUP_DIR } else { '.\backups' }
New-Item -ItemType Directory -Force -Path $backupRoot | Out-Null
$stamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ')
$stage = Join-Path $backupRoot "vaultshare-$stamp"
$archive = "$stage.zip"
if ((Test-Path -LiteralPath $stage) -or (Test-Path -LiteralPath $archive)) { throw 'A backup with this timestamp already exists' }
New-Item -ItemType Directory -Path $stage | Out-Null
try {
    & $pgDump "--dbname=$($env:DATABASE_URL)" '--format=custom' '--no-owner' '--file' (Join-Path $stage 'database.dump')
    if ($LASTEXITCODE -ne 0) { throw 'pg_dump failed' }
    Compress-Archive -LiteralPath $env:STORAGE_PATH -DestinationPath (Join-Path $stage 'private-storage.zip') -CompressionLevel Optimal
    Get-ChildItem -LiteralPath $stage -File | ForEach-Object {
        "$((Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLower())  $($_.Name)"
    } | Set-Content -LiteralPath (Join-Path $stage 'SHA256SUMS') -Encoding ascii
    Compress-Archive -LiteralPath $stage -DestinationPath $archive -CompressionLevel Optimal
} finally {
    Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
}

# Retention: keep the newest BACKUP_KEEP_LAST archives (names sort by timestamp).
Get-ChildItem -LiteralPath $backupRoot -File |
    Where-Object { $_.Name -match '^vaultshare-\d{8}T\d{6}Z\.zip$' } |
    Sort-Object Name -Descending | Select-Object -Skip $keep | Remove-Item -Force
Write-Output "Backup created: $archive"
