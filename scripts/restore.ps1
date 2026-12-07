# Restore a backup made by scripts/backup.ps1. Destructive for the target database;
# existing storage is moved aside, never deleted.
param([Parameter(Mandatory = $true)][string]$Archive)
$ErrorActionPreference = 'Stop'
if ($env:RESTORE_CONFIRM -ne 'YES') { throw 'Refusing to restore: set RESTORE_CONFIRM=YES to confirm.' }
if (-not $env:DATABASE_URL -or -not $env:STORAGE_PATH) { throw 'DATABASE_URL and STORAGE_PATH are required' }
if (-not (Test-Path -LiteralPath $Archive -PathType Leaf)) { throw 'Backup archive not found' }
$pgRestore = if ($env:PG_BIN_DIR) { Join-Path $env:PG_BIN_DIR 'pg_restore' } else { 'pg_restore' }

$stage = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage | Out-Null
try {
    Expand-Archive -LiteralPath $Archive -DestinationPath $stage
    $dir = Get-ChildItem -LiteralPath $stage -Directory -Filter 'vaultshare-*' | Select-Object -First 1
    if (-not $dir) { throw 'Archive is incomplete' }
    $dump = Join-Path $dir.FullName 'database.dump'
    $storageZip = Join-Path $dir.FullName 'private-storage.zip'
    if (-not (Test-Path -LiteralPath $dump) -or -not (Test-Path -LiteralPath $storageZip)) { throw 'Archive is incomplete' }
    $sums = Join-Path $dir.FullName 'SHA256SUMS'
    if (Test-Path -LiteralPath $sums) {
        foreach ($line in Get-Content -LiteralPath $sums) {
            $hash, $name = $line -split '\s+', 2
            $actual = (Get-FileHash -LiteralPath (Join-Path $dir.FullName $name) -Algorithm SHA256).Hash.ToLower()
            if ($actual -ne $hash) { throw 'Archive checksum mismatch' }
        }
    }

    & $pgRestore '--clean' '--if-exists' '--no-owner' '--exit-on-error' "--dbname=$($env:DATABASE_URL)" $dump
    if ($LASTEXITCODE -ne 0) { throw 'pg_restore failed' }

    $parent = Split-Path -Parent $env:STORAGE_PATH
    $storageName = Split-Path -Leaf $env:STORAGE_PATH
    New-Item -ItemType Directory -Force -Path $parent | Out-Null
    if (Test-Path -LiteralPath $env:STORAGE_PATH) {
        $aside = "$($env:STORAGE_PATH).pre-restore-$([DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ'))"
        Move-Item -LiteralPath $env:STORAGE_PATH -Destination $aside
        Write-Output "Existing storage moved to: $aside"
    }
    $storageStage = Join-Path $stage 'storage'
    Expand-Archive -LiteralPath $storageZip -DestinationPath $storageStage
    $extracted = Get-ChildItem -LiteralPath $storageStage -Directory | Select-Object -First 1
    if (-not $extracted) { throw 'Storage archive is empty' }
    Move-Item -LiteralPath $extracted.FullName -Destination (Join-Path $parent $storageName)
} finally {
    Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Output 'Restore completed. Verify application version, key availability, row counts and file hashes before serving traffic.'
