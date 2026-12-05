<#
  LOCAL ONLY: resets the reservations of one date on the docker compose stack, for manual testing through the UI.
  Never for GCP (use clear-all-reservations.sql there).

  Usage (from any folder):
    .\infra\operations\reset-local-reservations.ps1                     # the date the app books now: tomorrow (UTC+7)
    .\infra\operations\reset-local-reservations.ps1 -Date 2026-11-29
    .\infra\operations\reset-local-reservations.ps1 -Force              # no confirmation prompt

  1. Refuses while the app runs (something listens on localhost:$env:PORT, default 8080): stop bootRun first. The app
     then also starts again with empty in-memory caches (sold-out dates, vehicle owners).
  2. PostgreSQL: runs reset-local-reservations.sql. It deletes that date's reservations and their charges, refunds each
     wallet once (charges summed per wallet), and checks "80 of 80 spaces free" and "every balance = its ledger", all in
     ONE transaction: rolled back if a check fails. Users, vehicles, wallets and deposits stay.
  3. Redis: deletes only parking:reservations:<date>; the app rebuilds it from PostgreSQL on the next read.

  Safe to rerun: a rerun removes and refunds nothing more, and retries the Redis step.
  Registers, deposits and reserves nothing: test those flows yourself in the UI.
#>
param(
    [string]$Date = '',
    [switch]$Force
)

$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$SqlFile = Join-Path $PSScriptRoot 'reset-local-reservations.sql'
$Culture = [Globalization.CultureInfo]::InvariantCulture

function Test-PortOpen([int]$Port) {
    $client = New-Object System.Net.Sockets.TcpClient
    try { return ($client.ConnectAsync('127.0.0.1', $Port).Wait(1000) -and $client.Connected) }
    catch { return $false }
    finally { $client.Dispose() }
}

# Native calls: 'Continue' so that native stderr never becomes a terminating error in Windows PowerShell 5.1; the exit
# code is checked instead.
function Get-RunningServices {
    $ErrorActionPreference = 'Continue'
    $services = @(docker compose ps --status running --services)
    if ($LASTEXITCODE -ne 0) { throw 'docker compose ps failed: is Docker running?' }
    return $services
}

function Invoke-Redis {
    # One redis-cli command in the compose redis container; returns the reply as text.
    $ErrorActionPreference = 'Continue'
    $reply = docker compose exec -T redis redis-cli -a parking --no-auth-warning @args
    if ($LASTEXITCODE -ne 0) { throw "redis-cli $($args -join ' ') failed (exit $LASTEXITCODE)" }
    return ("$reply").Trim()
}

function Get-PsqlValue([string]$Query) {
    $ErrorActionPreference = 'Continue'
    $value = docker compose exec -T postgres psql -U parking -d parking -X -q -t -A -v ON_ERROR_STOP=1 -c $Query
    if ($LASTEXITCODE -ne 0) { throw "psql failed (exit $LASTEXITCODE): $Query" }
    return ("$value").Trim()
}

function Invoke-ResetSql([string]$ForDate) {
    # Prints the SQL file's report; returns psql's exit code (0 = committed, otherwise rolled back). stderr is merged
    # inside the container so that messages keep their order. $ForDate is already validated as yyyy-MM-dd.
    $ErrorActionPreference = 'Continue'
    $sql = (Get-Content -LiteralPath $SqlFile -Raw) -replace "`r`n", "`n"
    $sql | docker compose exec -T postgres sh -c 'psql -U parking -d parking -X -v date=$1 2>&1' sh $ForDate | Out-Host
    return $LASTEXITCODE
}

$exitCode = 0
Push-Location $RepoRoot
try {
    # The date the app books now: tomorrow in Asia/Ho_Chi_Minh (UTC+7, no daylight saving time).
    $bookedDate = [DateTime]::UtcNow.AddHours(7).Date.AddDays(1).ToString('yyyy-MM-dd', $Culture)
    if (-not $Date) { $Date = $bookedDate }
    $parsed = [DateTime]::MinValue
    if (-not [DateTime]::TryParseExact($Date, 'yyyy-MM-dd', $Culture, [Globalization.DateTimeStyles]::None, [ref]$parsed)) {
        throw "Invalid -Date '$Date': use yyyy-MM-dd, e.g. $bookedDate. Nothing was changed."
    }
    $Date = $parsed.ToString('yyyy-MM-dd', $Culture)
    $redisKey = "parking:reservations:$Date"

    Write-Host "Local reservation reset for $Date" -ForegroundColor Cyan
    if ($Date -ne $bookedDate) {
        Write-Host "  note: the app currently books $bookedDate (tomorrow, Asia/Ho_Chi_Minh)" -ForegroundColor Yellow
    }

    # 1. The app must be stopped: no concurrent writes, and no stale in-memory cache afterwards.
    $port = 8080
    if ($env:PORT) { $port = [int]$env:PORT }
    if (Test-PortOpen $port) {
        throw "Something is listening on localhost:$port. Stop the app (bootRun) first, then run this again. Nothing was changed."
    }
    Write-Host "  app: stopped (nothing on localhost:$port)"

    # 2. PostgreSQL and Redis must be up before anything changes.
    $running = Get-RunningServices
    foreach ($service in 'postgres', 'redis') {
        if ($running -notcontains $service) {
            throw "The compose service '$service' is not running: run 'docker compose up -d' first. Nothing was changed."
        }
    }
    $pong = Invoke-Redis PING
    if ($pong -ne 'PONG') { throw "Redis did not answer PING ('$pong'). Nothing was changed." }

    # 3. Show what will change, then ask.
    $count = Get-PsqlValue "SELECT count(*) FROM reservations WHERE reservation_date = '$Date'"
    $keyExists = Invoke-Redis EXISTS $redisKey
    Write-Host "  PostgreSQL: $count reservation(s) on $Date"
    Write-Host "  Redis: $redisKey $(if ($keyExists -eq '1') { 'exists' } else { 'does not exist' })"
    if (-not $Force) {
        $answer = Read-Host "Reset $count reservation(s) for $Date on LOCAL (refund the charges, delete the Redis key)? (y/N)"
        if ($answer -notmatch '^(y|yes)$') {
            Write-Host 'Cancelled. Nothing was changed.'
            return
        }
    }

    # 4. PostgreSQL: reset + verification in one transaction (reset-local-reservations.sql).
    Write-Host ''
    Write-Host 'PostgreSQL: reset and verify (one transaction)' -ForegroundColor Cyan
    $sqlExit = Invoke-ResetSql $Date
    if ($sqlExit -ne 0) {
        throw "PostgreSQL step failed (psql exit $sqlExit): the transaction was not committed, nothing changed. Redis was not touched."
    }

    # 5. Redis: only this date's reservation cache.
    Write-Host ''
    Write-Host "Redis: delete $redisKey" -ForegroundColor Cyan
    try {
        $null = Invoke-Redis DEL $redisKey
        $left = Invoke-Redis EXISTS $redisKey
    } catch {
        $left = $_.Exception.Message
    }
    if ($left -ne '0') {
        throw ("PostgreSQL reset is COMMITTED, but the Redis key $redisKey was NOT cleared ($left). " +
            "Do not start the app yet: fix Redis (docker compose up -d redis) and run this script again. " +
            'The PostgreSQL step then removes and refunds nothing; only the Redis step is retried.')
    }
    Write-Host '  cleared'

    Write-Host ''
    Write-Host "DONE: $Date is reset. 80 of 80 spaces free, every balance matches its ledger, Redis key cleared." -ForegroundColor Green
    Write-Host 'Start the app (cd backend; .\gradlew bootRun) and test in the UI.'
} catch {
    Write-Host ''
    Write-Host "FAILED: $($_.Exception.Message)" -ForegroundColor Red
    $exitCode = 1
} finally {
    Pop-Location
}
exit $exitCode
