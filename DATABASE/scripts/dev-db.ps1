# ==================================================================
# dev-db.ps1 — private development PostgreSQL cluster inside the project
# (DATABASE\.pgdata, port 5433). Does not touch the system PostgreSQL service.
#
#   powershell -ExecutionPolicy Bypass -File DATABASE\scripts\dev-db.ps1 init     # create cluster + role + database
#   powershell -ExecutionPolicy Bypass -File DATABASE\scripts\dev-db.ps1 start
#   powershell -ExecutionPolicy Bypass -File DATABASE\scripts\dev-db.ps1 stop
#   powershell -ExecutionPolicy Bypass -File DATABASE\scripts\dev-db.ps1 status
#   powershell -ExecutionPolicy Bypass -File DATABASE\scripts\dev-db.ps1 postgis  # add PostGIS (no admin rights needed)
#   powershell -ExecutionPolicy Bypass -File DATABASE\scripts\dev-db.ps1 demo     # create the separate Admin Demo database
#
# Binaries: PG_BIN if set; otherwise .pgsql\bin once the "postgis" action has built it; otherwise
# C:\Program Files\PostgreSQL\18\bin. App credentials come from DATABASE_URL in BACKEND\.env (the
# shared API's settings; -EnvFile overrides the location). The cluster superuser password is stored
# as DEV_PG_SUPERUSER_PASSWORD in the same file (git-ignored).
#
# "postgis" follows the PostGIS bundle's own instructions (copy bin, lib, share into the PostgreSQL
# folder) but into .pgsql, a private copy of the PostgreSQL binaries, so C:\Program Files is never
# modified. Files PostgreSQL already has (newer OpenSSL, curl, zlib, ...) are never replaced.
# ==================================================================
param(
  [Parameter(Mandatory = $true)][ValidateSet('init', 'start', 'stop', 'status', 'postgis', 'demo')][string]$Action,
  # official OSGeo build for PostgreSQL 18 (64-bit); its published .md5 file is checked before use
  [string]$PostgisZipUrl = 'https://download.osgeo.org/postgis/windows/pg18/postgis-bundle-pg18-3.7.0x64.zip',
  # the backend's .env (DATABASE_URL, DEMO_DATABASE_URL, DEV_PG_SUPERUSER_PASSWORD)
  [string]$EnvFile = ''
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot   # the DATABASE folder; the cluster files live here
$envFile = if ($EnvFile) { $EnvFile } else { Join-Path (Split-Path -Parent $root) 'BACKEND\.env' }
if (-not (Test-Path $envFile)) { throw "$envFile not found. Create it first: cd BACKEND; npm run env:init" }
$data = Join-Path $root '.pgdata'
$port = 5433
$systemBin = if ($env:PG_BIN) { $env:PG_BIN } else { 'C:\Program Files\PostgreSQL\18\bin' }
$localPg = Join-Path $root '.pgsql'        # private PostgreSQL copy with PostGIS (built by "postgis")
$postgisDir = Join-Path $root '.postgis'   # extracted PostGIS bundle
$bin = if ($env:PG_BIN) { $env:PG_BIN } elseif (Test-Path (Join-Path $localPg 'bin\postgres.exe')) { Join-Path $localPg 'bin' } else { $systemBin }

# pg_ctl's child postgres process inherits console/pipe handles and can block the caller, and
# shares the caller's console (a Ctrl-C there would stop the server). Start-Process gives it its
# own hidden console, so it is fully detached from the terminal that started it.
function Start-Cluster {
  $pidFile = Join-Path $data 'postmaster.pid'
  if (Test-Path $pidFile) {
    $oldPid = [int]((Get-Content $pidFile -TotalCount 1).Trim())
    if (-not (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) { Remove-Item $pidFile -Force }  # stale after a crash
  }
  # data files PostGIS uses for coordinate transformations and rasters, when the binaries include them
  $pgHome = Split-Path $bin
  $proj = Get-ChildItem (Join-Path $pgHome 'share\contrib') -Directory -Filter 'postgis-*' -ErrorAction SilentlyContinue |
    ForEach-Object { Join-Path $_.FullName 'proj' } | Where-Object { Test-Path (Join-Path $_ 'proj.db') } | Select-Object -First 1
  if ($proj) { $env:PROJ_DATA = $proj; $env:PROJ_LIB = $proj }
  if (Test-Path (Join-Path $pgHome 'gdal-data')) { $env:GDAL_DATA = Join-Path $pgHome 'gdal-data' }

  $pgArgs = @('-D', "`"$data`"", '-o', "`"-p $port -c listen_addresses=localhost`"", '-l', "`"$(Join-Path $data 'server.log')`"", 'start')
  Start-Process -FilePath (Join-Path $bin 'pg_ctl.exe') -ArgumentList $pgArgs -WindowStyle Hidden
  for ($i = 0; $i -lt 240; $i++) {   # up to 2 minutes (crash recovery on a slow disk can take a while)
    & (Join-Path $bin 'pg_isready.exe') -h localhost -p $port -q
    if ($LASTEXITCODE -eq 0) { return }
    Start-Sleep -Milliseconds 500
  }
  throw "PostgreSQL did not start on port $port. See .pgdata\server.log"
}

function Get-EnvValue([string]$name) {
  $line = Get-Content $envFile | Where-Object { $_ -match "^$name=" } | Select-Object -First 1
  if ($line) { return $line.Substring($name.Length + 1) } else { return $null }
}

# Extracts a zip without its top-level folder, refusing entries that would land outside $Target
function Expand-Bundle([string]$Zip, [string]$Target) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  New-Item -ItemType Directory -Force -Path $Target | Out-Null
  $rootFull = [IO.Path]::GetFullPath($Target).TrimEnd('\') + '\'
  $z = [IO.Compression.ZipFile]::OpenRead($Zip)
  try {
    foreach ($e in $z.Entries) {
      $parts = $e.FullName -split '/', 2
      if ($parts.Count -lt 2 -or -not $parts[1]) { continue }
      $dest = [IO.Path]::GetFullPath((Join-Path $Target ($parts[1] -replace '/', '\')))
      if (-not $dest.StartsWith($rootFull, [StringComparison]::OrdinalIgnoreCase)) { throw "Unsafe path in archive: $($e.FullName)" }
      if ($e.FullName.EndsWith('/')) { New-Item -ItemType Directory -Force -Path $dest | Out-Null; continue }
      New-Item -ItemType Directory -Force -Path (Split-Path $dest) | Out-Null
      [IO.Compression.ZipFileExtensions]::ExtractToFile($e, $dest, $true)
    }
  } finally { $z.Dispose() }
}

function Test-Running { & (Join-Path $bin 'pg_isready.exe') -h localhost -p $port -q; return ($LASTEXITCODE -eq 0) }

switch ($Action) {
  'init' {
    if (Test-Path (Join-Path $data 'PG_VERSION')) { Write-Output 'Cluster already exists.'; break }
    $url = [System.Uri](Get-EnvValue 'DATABASE_URL')
    $appUser = $url.UserInfo.Split(':')[0]
    $appPass = [System.Uri]::UnescapeDataString($url.UserInfo.Split(':')[1])
    $dbName = $url.AbsolutePath.Trim('/')

    $chars = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'.ToCharArray()
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $bytes = New-Object byte[] 24; $rng.GetBytes($bytes)
    $superPass = -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
    Add-Content -Path $envFile -Value "`n# Development cluster superuser (scripts/dev-db.ps1)`nDEV_PG_SUPERUSER_PASSWORD=$superPass"

    $pwFile = Join-Path $env:TEMP ("pgpw-" + [guid]::NewGuid().ToString() + '.txt')
    Set-Content -Path $pwFile -Value $superPass -NoNewline -Encoding ascii
    try {
      & (Join-Path $bin 'initdb.exe') -D $data -U pgdev --pwfile=$pwFile --auth=scram-sha-256 -E UTF8 --locale=C | Out-Null
    } finally { Remove-Item $pwFile -Force }
    if ($LASTEXITCODE -ne 0) { throw 'initdb failed' }

    Start-Cluster
    $env:PGPASSWORD = $superPass
    $sql = "CREATE ROLE $appUser LOGIN PASSWORD '$($appPass.Replace("'", "''"))';"
    & (Join-Path $bin 'psql.exe') -h localhost -p $port -U pgdev -d postgres -v ON_ERROR_STOP=1 -q -c $sql
    & (Join-Path $bin 'psql.exe') -h localhost -p $port -U pgdev -d postgres -v ON_ERROR_STOP=1 -q -c "CREATE DATABASE $dbName OWNER $appUser ENCODING 'UTF8' TEMPLATE template0;"
    & (Join-Path $bin 'psql.exe') -h localhost -p $port -U pgdev -d $dbName -v ON_ERROR_STOP=1 -q -c "ALTER SCHEMA public OWNER TO $appUser; REVOKE ALL ON SCHEMA public FROM PUBLIC; GRANT ALL ON SCHEMA public TO $appUser;"
    Remove-Item Env:\PGPASSWORD

    # point the app at the development cluster
    $lines = (Get-Content $envFile) -replace '^(DATABASE_URL=postgres://[^@]+@localhost):5432/', "`${1}:$port/"
    [System.IO.File]::WriteAllLines($envFile, $lines, (New-Object System.Text.UTF8Encoding $false))
    Write-Output "Development cluster ready on port $port (data: .pgdata). DATABASE_URL now uses port $port."
  }
  'start' {
    if (Test-Running) { Write-Output "Already running on port $port."; break }
    Start-Cluster; Write-Output "Development cluster running on port $port ($bin)."
  }
  'stop' { & (Join-Path $bin 'pg_ctl.exe') -D $data -m fast -w stop }
  'status' { & (Join-Path $bin 'pg_ctl.exe') -D $data status; Write-Output "Binaries: $bin" }
  'postgis' {
    $superPass = Get-EnvValue 'DEV_PG_SUPERUSER_PASSWORD'
    if (-not $superPass) { throw 'DEV_PG_SUPERUSER_PASSWORD is missing from BACKEND\.env (it is created by "dev-db.ps1 init").' }

    # 1. the PostGIS bundle, verified against the checksum published next to it
    if (-not (Test-Path (Join-Path $postgisDir 'share\extension\postgis.control'))) {
      $tmp = Join-Path $env:TEMP ('postgis-' + [guid]::NewGuid().ToString())
      New-Item -ItemType Directory -Path $tmp | Out-Null
      try {
        $zip = Join-Path $tmp ([IO.Path]::GetFileName($PostgisZipUrl))
        $ProgressPreference = 'SilentlyContinue'
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Write-Output "Downloading $PostgisZipUrl (about 80 MB) ..."
        Invoke-WebRequest -Uri $PostgisZipUrl -OutFile $zip -UseBasicParsing
        Invoke-WebRequest -Uri "$PostgisZipUrl.md5" -OutFile "$zip.md5" -UseBasicParsing
        $expected = ((Get-Content "$zip.md5" -Raw).Trim() -split '\s+')[0].ToLower()
        $actual = (Get-FileHash $zip -Algorithm MD5).Hash.ToLower()
        if ($expected -ne $actual) { throw "Checksum mismatch for $zip (expected $expected, got $actual). Nothing was installed." }
        Write-Output "Checksum OK ($actual). Extracting to .postgis ..."
        Expand-Bundle $zip $postgisDir
      } finally { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }
    }

    # 2. stop the cluster (it may be running from the system binaries or from .pgsql)
    if (Test-Running) { & (Join-Path $bin 'pg_ctl.exe') -D $data -m fast -w stop | Out-Null }

    # 3. private PostgreSQL copy (refreshed from the system installation on every run), then the PostGIS
    #    files on top WITHOUT replacing anything PostgreSQL already has
    $pgHome = Split-Path $systemBin
    foreach ($d in 'bin', 'lib', 'share') {
      robocopy (Join-Path $pgHome $d) (Join-Path $localPg $d) /E /R:1 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
      if ($LASTEXITCODE -ge 8) { throw "Copying PostgreSQL '$d' to .pgsql failed (robocopy exit code $LASTEXITCODE)." }
    }
    robocopy $postgisDir $localPg /E /XC /XN /XO /R:1 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "Copying the PostGIS files to .pgsql failed (robocopy exit code $LASTEXITCODE)." }
    $bin = Join-Path $localPg 'bin'

    # 4. start from .pgsql and enable the extension (CREATE EXTENSION postgis needs a superuser)
    Start-Cluster
    $dbName = ([System.Uri](Get-EnvValue 'DATABASE_URL')).AbsolutePath.Trim('/')
    $env:PGPASSWORD = $superPass
    try {
      & (Join-Path $bin 'psql.exe') -h localhost -p $port -U pgdev -d $dbName -v ON_ERROR_STOP=1 -q -c 'CREATE EXTENSION IF NOT EXISTS postgis;'
      if ($LASTEXITCODE -ne 0) { throw 'CREATE EXTENSION postgis failed (see the message above and .pgdata\server.log).' }
      & (Join-Path $bin 'psql.exe') -h localhost -p $port -U pgdev -d $dbName -At -c 'SELECT postgis_full_version();'
    } finally { Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue }
    Write-Output "PostGIS is enabled in '$dbName' (cluster now runs from .pgsql). Next: cd BACKEND; npm run db:migrate (applies migration 005)."
  }
  'demo' {
    # a separate database for the Admin Demo, owned by the application role (demo data never mixes with real data)
    $superPass = Get-EnvValue 'DEV_PG_SUPERUSER_PASSWORD'
    if (-not $superPass) { throw 'DEV_PG_SUPERUSER_PASSWORD is missing from BACKEND\.env (it is created by "dev-db.ps1 init").' }
    if (-not (Test-Running)) { Start-Cluster }
    $url = [System.Uri](Get-EnvValue 'DATABASE_URL')
    $appUser = $url.UserInfo.Split(':')[0]
    $demoDb = $url.AbsolutePath.Trim('/') + '_demo'
    $env:PGPASSWORD = $superPass
    try {
      $exists = & (Join-Path $bin 'psql.exe') -h localhost -p $port -U pgdev -d postgres -At -c "SELECT 1 FROM pg_database WHERE datname = '$demoDb'"
      if ($exists -ne '1') {
        & (Join-Path $bin 'psql.exe') -h localhost -p $port -U pgdev -d postgres -v ON_ERROR_STOP=1 -q -c "CREATE DATABASE $demoDb OWNER $appUser ENCODING 'UTF8' TEMPLATE template0;"
        if ($LASTEXITCODE -ne 0) { throw 'CREATE DATABASE failed.' }
        & (Join-Path $bin 'psql.exe') -h localhost -p $port -U pgdev -d $demoDb -v ON_ERROR_STOP=1 -q -c "ALTER SCHEMA public OWNER TO $appUser; REVOKE ALL ON SCHEMA public FROM PUBLIC; GRANT ALL ON SCHEMA public TO $appUser;"
      }
      # PostGIS too when the binaries have it, so the demo uses the same spatial engine
      $hasPostgis = & (Join-Path $bin 'psql.exe') -h localhost -p $port -U pgdev -d $demoDb -At -c "SELECT 1 FROM pg_available_extensions WHERE name = 'postgis'"
      if ($hasPostgis -eq '1') { & (Join-Path $bin 'psql.exe') -h localhost -p $port -U pgdev -d $demoDb -q -c 'CREATE EXTENSION IF NOT EXISTS postgis;' }
    } finally { Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue }
    if (-not (Get-EnvValue 'DEMO_DATABASE_URL')) {
      $demoUrl = (Get-EnvValue 'DATABASE_URL') -replace '/[^/]+$', "/$demoDb"
      Add-Content -Path $envFile -Value "`n# Admin Demo: separate database with sample data (scripts/dev-db.ps1 demo)`nDEMO_DATABASE_URL=$demoUrl"
    }
    Write-Output "Demo database '$demoDb' is ready and DEMO_DATABASE_URL is set in BACKEND\.env. Next: cd BACKEND; npm run demo:setup"
  }
}
