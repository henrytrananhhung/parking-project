<#
  Load test of the DEPLOYED Cloud Run service, k6 running on this machine or, with -InGcp, on a Cloud Build worker in
  the service's region (Windows PowerShell 5.1 or later). Never uses Docker or the local run-load-test.sh stack.
  Results: infra/load-test/gcp/results/<NAME>.* (local runs: infra/load-test/local/results/).
  The runbook (prerequisites, a full session, costs): infra/load-test/README.md, section 4.

  Usage, from the repository root (.\infra\load-test\gcp\run-load-test.ps1 ACTION ...):
    preflight                  read-only: service, M3, scaling, Cloud SQL + Redis via the bastion, lot
    seed [-Users 5000]         once per session: register the load-test users through the public API
    reset [-MinInstances N]    before EVERY benchmark: remove the load-test reservations (refunded), clear their Redis
                               cache, replace the instances; checks 80/80 free; then waits (up to 5 min) until Cloud
                               Monitoring reports the minimum instances for the new revision. -MinInstances: change the
                               service-level minimum with the same revision (omitted: keep it)
    reset -InstancesOnly       only the instance wait (and read-only checks) of an earlier reset that timed out: no
                               database, Redis or revision change
    run NAME [-Rate 1500] [-Duration 180s] [-PreVus 2000] [-MaxVus 2000] [-ConnectSeconds 20]
                               refuses unless 80/80 free (no reset of its own); one k6 run: connect phase, then the
                               measured window; audit, monitoring, report
    run NAME -InGcp [-BuildMachine e2-highcpu-8]
                               the same, k6 on Cloud Build (cloud-build/cloudbuild.yaml + run-k6.sh): the load does not
                               depend on this machine's connection. Builds and deploys nothing
    race NAME [-RaceUsers 1000]
                               refuses unless 80/80 free; the 8 PM race (race-test.js): the racers reserve at the same
                               moment; board, plate suffixes and audit checked
    report NAME                iterations, throughput, latency, outcomes, resources, audit (a race: its own report)
    monitor NAME               autoscaling summary, then Cloud Run / Cloud SQL / Memorystore metrics per minute around the run
    verify [NAME]              money/booking audit, load-test rows, demo data unchanged (read-only)
    cleanup                    end of session: remove ALL load-test data (+ cache and instances), minimum instances
                               back to 1

  Authentication: the load-test users are registered through the public API; the tokens the service issues are kept
  in infra/load-test/gcp/.session/ (git-ignored, deleted by cleanup). The JWT signing key never leaves Secret Manager.
  Database and Redis are private: SQL (psql) and the one Redis command go through an IAP SSH tunnel to the existing
  bastion, with the existing db-password and redis-password secrets read into memory only. Nothing is ever printed.
  -InGcp uploads the k6 scripts and users.json to a prefix of its own in gs://<project>-loadtest (no public access, no
  soft delete) and deletes everything under it after the run; the tokens never appear in build logs or settings.
#>
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [ValidateSet('preflight', 'seed', 'reset', 'run', 'race', 'report', 'monitor', 'verify', 'cleanup')]
    [string]$Action,
    [Parameter(Position = 1)][string]$Name = '',
    [string]$BaseUrl = '',             # default: the URL of the Cloud Run service
    [int]$Rate = 1500,
    [string]$Duration = '180s',
    [int]$PreVus = 2000,
    [int]$MaxVus = 2000,
    [int]$OpenSeconds = 10,
    [int]$ConnectSeconds = 20,         # run: every pre-allocated VU opens its connection in this many seconds before the window
    [int]$Users = 5000,
    [int]$RaceUsers = 1000,            # race: racers (the first N seeded users), all reserving at the same moment
    [int]$SeedBatch = 50,
    [switch]$Force,                    # cleanup without the confirmation prompt
    [string]$MinInstances = '',        # reset: new service-level minimum instances (0..maximum); empty: keep the current one
    [switch]$InstancesOnly,            # reset: only the instance wait of an earlier reset (no database, Redis or revision change)
    [switch]$InGcp,                    # run: k6 on a Cloud Build worker in $Region instead of this machine
    # -InGcp: the Cloud Build machine. Empty: Cloud Build's default, e2-standard-2 (2 vCPUs), the only type this
    # project may use in asia-southeast1 (larger ones fail "due to quota restrictions"); k6 saturates it at about
    # 500 requests/s. e2-highcpu-8 / e2-highcpu-32 only where the project's default-pool quota allows them.
    [ValidateSet('', 'e2-highcpu-8', 'e2-highcpu-32')]
    [string]$BuildMachine = '',
    [string]$ProjectId = 'parking-project-demo-2026',
    [string]$Region = 'asia-southeast1'
)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Here = $PSScriptRoot
$Shared = Join-Path (Split-Path -Parent $Here) 'shared'      # infra/load-test/shared: workload and audit used by local and gcp
$Root = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $Here))   # the repository (infra/load-test/gcp -> ../../..)
$ResultsDir = Join-Path $Here 'results'                     # git-ignored
$PrivateDir = Join-Path $Here '.session'                    # git-ignored: bearer tokens of the load-test users
$UsersFile = Join-Path $PrivateDir 'users.json'
$FingerprintFile = Join-Path $PrivateDir 'fingerprint.json'  # the non-test data before seeding
$PendingCacheFile = Join-Path $PrivateDir 'pending-cache-reset.txt'
$LastK6File = Join-Path $PrivateDir 'last-k6-exit.txt'
$Service = 'parking-reservation'
$SqlInstance = 'parking-db'
$DbPasswordSecret = 'db-password'
$RedisInstance = 'parking-redis'
$RedisSecret = 'redis-password'
$Bastion = 'parking-bastion'
$BastionZone = 'asia-southeast1-c'
$SqlPort = 25432                # local ends of the tunnel (15432 is the docker compose PostgreSQL)
$RedisPort = 16379
$QuietSeconds = 60              # the Cloud Run request timeout: no request of a finished k6 run outlives it
$NormalMinInstances = 1         # restored by cleanup (a test session raises it to 8)
$MonitoringDelaySeconds = 240   # Cloud Monitoring needs a few minutes before the last minute of a run is readable
# reset's instance wait: Cloud Run samples instance_count every 60 s and Monitoring shows a sample up to 180 s later.
$InstanceWaitSeconds = 300      # give up after 5 minutes (reset -InstancesOnly continues later)
$InstancePollSeconds = 30
$InstanceSampleMaxAge = 300     # a minute that ended longer ago than this is stale: not evidence of the current state
$BuildBucket = "$ProjectId-loadtest"            # -InGcp staging: scripts and tokens in, results out; emptied after each run
$BuildTag = 'lt-gcp'                            # the tag of every load-test build (cloudbuild.yaml)
$BuildRunning = @('PENDING', 'QUEUED', 'WORKING')
$script:Tunnel = $null
$script:DbPassword = $null
$script:BuildAccount = $null
$script:RevisionReplaced = $false   # set by Update-Revision: reset/cleanup started a new revision
$script:ClearedDates = @()          # set by Reset-ReservationCache: dates whose Redis reservation cache was deleted
. (Join-Path $Here 'observe.ps1')   # load-generator sampler, k6 time series, run stages

# ---------------------------------------------------------------------------------------------------------------
# Helpers: native commands, gcloud, files
# ---------------------------------------------------------------------------------------------------------------

function Get-NativeText {
    # Output of a native command (stderr ignored), as one string. 'Continue': Windows PowerShell 5.1 would turn
    # stderr lines (git's line-ending warnings, gcloud's notices) into terminating errors.
    $ErrorActionPreference = 'Continue'
    $rest = @($args | Select-Object -Skip 1)
    $out = & $args[0] @rest 2>$null
    return (@($out) -join "`n").Trim()
}

function Get-GitRevision {
    $ErrorActionPreference = 'Continue'
    $rev = Get-NativeText git -C $Root rev-parse --short HEAD
    & git -C $Root diff --quiet 2>$null
    if ($LASTEXITCODE -ne 0) { $rev += ' + uncommitted changes' }
    return $rev
}

function Get-GcloudJson {
    # Read-only gcloud call: the parsed JSON, or nothing if it fails (not found, API disabled). An expired gcloud login
    # is reported as such instead of looking like a missing resource.
    $ErrorActionPreference = 'Continue'
    $output = & gcloud @args --project $ProjectId --format=json --quiet 2>&1
    if ($LASTEXITCODE -ne 0) {
        if ((@($output | Where-Object { $_ -is [System.Management.Automation.ErrorRecord] }) -join ' ') -match 'gcloud auth login|Reauthentication') {
            throw 'gcloud needs you to sign in again: gcloud auth login'
        }
        return $null
    }
    $json = @($output | Where-Object { $_ -isnot [System.Management.Automation.ErrorRecord] }) -join "`n"
    if (-not $json) { return $null }
    return ($json | ConvertFrom-Json)
}

function Read-SecretValue([string]$Secret) {
    # Latest version, in memory only (never printed or written).
    $ErrorActionPreference = 'Continue'
    $value = & gcloud secrets versions access latest --secret $Secret --project $ProjectId --quiet 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $value) { throw "Cannot read secret $Secret." }
    return ($value -join "`n")
}

function Get-ServiceInfo {
    $svc = Get-GcloudJson run services describe $Service --region $Region
    if (-not $svc) { throw "Cloud Run service $Service not found in $Region (project ${ProjectId})." }
    $c = $svc.spec.template.spec.containers[0]
    $envVars = @{}
    foreach ($e in @($c.env)) { if ($e -and $e.name) { $envVars[$e.name] = $e.value } }
    $ann = $svc.metadata.annotations
    $tAnn = $svc.spec.template.metadata.annotations
    return [pscustomobject]@{
        Url         = $svc.status.url
        Revision    = $svc.status.latestReadyRevisionName
        LatestCreated = $svc.status.latestCreatedRevisionName
        Traffic     = @($svc.status.traffic)   # revisionName and percent per entry (latestRevision entries resolved)
        Cpu         = $c.resources.limits.cpu
        Memory      = $c.resources.limits.memory
        Concurrency = $svc.spec.template.spec.containerConcurrency
        Min         = $ann.'run.googleapis.com/minScale'
        Max         = $ann.'run.googleapis.com/maxScale'
        RevisionMin = $tAnn.'autoscaling.knative.dev/minScale'
        RevisionMax = $tAnn.'autoscaling.knative.dev/maxScale'
        CpuThrottle = $tAnn.'run.googleapis.com/cpu-throttling'
        Env         = $envVars
    }
}

function Resolve-BaseUrl {
    if ($BaseUrl) { return $BaseUrl.TrimEnd('/') }
    return (Get-ServiceInfo).Url
}

function Get-SqlSummary {
    $sql = Get-GcloudJson sql instances describe $SqlInstance
    if (-not $sql) { return 'not found' }
    $flags = (@($sql.settings.databaseFlags) | Where-Object { $_ } | ForEach-Object { "$($_.name)=$($_.value)" }) -join ','
    return "tier=$($sql.settings.tier) flags=$flags"
}

function Get-RedisSummary {
    $r = Get-GcloudJson redis instances describe $RedisInstance --region $Region
    if (-not $r) { return 'not found' }
    return "state=$($r.state) version=$($r.redisVersion) tier=$($r.tier) size=$($r.memorySizeGb)GB maxmemory-policy=$($r.redisConfigs.'maxmemory-policy')"
}

function Assert-K6 {
    if (-not (Get-Command k6 -ErrorAction SilentlyContinue)) {
        throw 'k6 is not installed on this machine: winget install k6 --source winget (then open a new terminal).'
    }
}

function Find-Psql {
    $cmd = Get-Command psql -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $installed = Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\psql.exe' -ErrorAction SilentlyContinue |
        Sort-Object FullName -Descending | Select-Object -First 1
    if ($installed) { return $installed.FullName }
    throw 'psql is not installed (client only, no server): winget install --id PostgreSQL.PostgreSQL.17 --exact --override "--mode unattended --unattendedmodeui none --disable-components server,pgAdmin,stackbuilder"'
}

function ConvertTo-Seconds([string]$Value) {
    $match = [regex]::Match("$Value", '^(?:(\d+)m)?(?:(\d+)s)?$')
    if (-not $Value -or -not $match.Success) { throw "Durations look like 180s, 3m or 2m30s (got '$Value')." }
    $minutes = 0; $secs = 0
    if ($match.Groups[1].Success) { $minutes = [int]$match.Groups[1].Value }
    if ($match.Groups[2].Success) { $secs = [int]$match.Groups[2].Value }
    return $minutes * 60 + $secs
}

function ConvertTo-K6Path([string]$Path) { return $Path -replace '\\', '/' }

function Read-UsersFile {
    # Metadata only (the tokens stay in the file).
    if (-not (Test-Path $UsersFile)) { return $null }
    $f = Get-Content -LiteralPath $UsersFile -Raw | ConvertFrom-Json
    return [pscustomobject]@{ Tag = $f.tag; BaseUrl = $f.baseUrl; ExpiresAt = $f.expiresAt; Count = @($f.users).Count; FirstToken = $f.users[0].t }
}

function Format-Rows($Rows) { return ($Rows | Format-Table -AutoSize | Out-String -Width 200).TrimEnd() }

# ---------------------------------------------------------------------------------------------------------------
# k6, the lot, and the "no request in flight" guard
# ---------------------------------------------------------------------------------------------------------------

function Invoke-K6([string]$Script, [string]$OutBase, [hashtable]$Vars, [switch]$NoSummaryExport) {
    # Runs k6 with live output (seed, race), keeps the output (UTF-8) and the summary export; returns the exit code.
    # k6's summary export also contains what setup() returned: the seeding run must not write one (its setup data are
    # the tokens). The load test runs through Invoke-K6Observed instead.
    $k6Args = @('run', '--quiet')
    if (-not $NoSummaryExport) { $k6Args += "--summary-export=$(ConvertTo-K6Path "$OutBase.json")" }
    foreach ($kv in $Vars.GetEnumerator()) { $k6Args += @('-e', "$($kv.Key)=$($kv.Value)") }
    $k6Args += (ConvertTo-K6Path (Join-Path $Here $Script))
    $previous = [Console]::OutputEncoding
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    try {
        $ErrorActionPreference = 'Continue'
        & k6 @k6Args 2>&1 | ForEach-Object { $line = "$_"; Write-Host $line; $line } | Out-File -FilePath "$OutBase.txt" -Encoding utf8
        $code = $LASTEXITCODE
    } finally {
        [Console]::OutputEncoding = $previous
        New-Item -ItemType Directory -Force $PrivateDir | Out-Null
        (Get-Date).ToUniversalTime().ToString('o') | Set-Content -LiteralPath $LastK6File -Encoding ascii
    }
    Add-Content -LiteralPath "$OutBase.txt" -Value "k6 exit code: $code$(if ($code -eq 99) { ' (thresholds crossed)' })" -Encoding utf8
    return $code
}

function Invoke-K6Observed([string]$Script, [string]$OutBase, [hashtable]$Vars, [int]$DurationSeconds) {
    # The load test's k6 run, quiet on the console. k6 writes its log (warnings, console.log lines such as window-start)
    # to OutBase.k6.log with its own --log-output, and its end-of-test summary text is appended there after the run.
    # The console shows the progress (Show-K6Progress). Beside k6: its REST API on $K6ApiAddress, sampled with the load
    # generator every 5 s (OutBase.generator.csv, OutBase.k6api.ndjson), and its web dashboard exported to
    # OutBase.dashboard.html. Returns the exit code; a run that did not complete (not 0 or 99) prints k6's errors.
    $log = "$OutBase.k6.log"
    $stdout = "$OutBase.k6-stdout.tmp"; $stderr = "$OutBase.k6-stderr.tmp"
    foreach ($f in $log, $stdout, $stderr) { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue }
    $k6Args = @('run', '--quiet', '--address', $K6ApiAddress, "--log-output=file=$(ConvertTo-K6Path $log)", "--summary-export=$(ConvertTo-K6Path "$OutBase.json")")
    foreach ($kv in $Vars.GetEnumerator()) { $k6Args += @('-e', "$($kv.Key)=$($kv.Value)") }
    $k6Args += (ConvertTo-K6Path (Join-Path $Here $Script))
    $argLine = ($k6Args | ForEach-Object { if ("$_" -match '\s') { '"' + $_ + '"' } else { "$_" } }) -join ' '
    $dashboard = @{ K6_WEB_DASHBOARD = 'true'; K6_WEB_DASHBOARD_EXPORT = (ConvertTo-K6Path "$OutBase.dashboard.html"); K6_WEB_DASHBOARD_PERIOD = '5s'; K6_WEB_DASHBOARD_OPEN = 'false' }
    $sampler = $null; $p = $null; $code = 255
    try {
        foreach ($kv in $dashboard.GetEnumerator()) { Set-Item -Path "env:$($kv.Key)" -Value $kv.Value }
        $sampler = Start-GeneratorSampler $OutBase
        $p = Start-Process -FilePath (Get-Command k6).Source -ArgumentList $argLine -NoNewWindow -PassThru `
            -RedirectStandardOutput $stdout -RedirectStandardError $stderr
        $null = $p.Handle   # Windows PowerShell 5.1: keeps ExitCode readable once the process has ended
        $state = @{ Count = 0; Ws = $null; Prev = $null; Bucket = -1; Opened = $false; Closed = $false; Failed = $false }
        while (-not $p.HasExited) {
            Start-Sleep -Seconds 1
            if ($state.Failed) { continue }
            try { Show-K6Progress $OutBase $state $DurationSeconds }
            catch {   # the progress is display only: the run goes on without it
                $state.Failed = $true
                Write-Host "   (progress display stopped: $($_.Exception.Message); k6 keeps running, see the report at the end)" -ForegroundColor Yellow
            }
        }
        $p.WaitForExit()
        $code = $p.ExitCode
    } finally {
        # This script failed or was interrupted while k6 still runs (k6 is not a job of this console's pipeline, so
        # nothing else stops it): stop it, so no load test goes on unobserved. The "last k6" time below follows the stop.
        if ($p -and -not $p.HasExited) {
            Write-Host 'Stopping k6 (this script did not complete).' -ForegroundColor Yellow
            try { $p.Kill(); $null = $p.WaitForExit(10000) } catch { }
        }
        Stop-GeneratorSampler $sampler
        foreach ($k in $dashboard.Keys) { Remove-Item -Path "env:$k" -ErrorAction SilentlyContinue }
        foreach ($f in $stdout, $stderr) {   # the end-of-test summary (stdout) and anything k6 wrote before its logger
            if ((Test-Path -LiteralPath $f) -and (Get-Item -LiteralPath $f).Length -gt 0) { Add-Content -LiteralPath $log -Value (Get-Content -LiteralPath $f -Encoding UTF8) -Encoding utf8 }
            Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue
        }
        Add-Content -LiteralPath $log -Value "k6 exit code: $code$(if ($code -eq 99) { ' (thresholds crossed)' })" -Encoding utf8
        New-Item -ItemType Directory -Force $PrivateDir | Out-Null
        (Get-Date).ToUniversalTime().ToString('o') | Set-Content -LiteralPath $LastK6File -Encoding ascii
    }
    if ($code -ne 0 -and $code -ne 99) {
        Write-Host "k6 did not complete (exit code $code). Last errors from gcp/results/$(Split-Path $log -Leaf):" -ForegroundColor Yellow
        $errors = @(Get-Content -LiteralPath $log | Where-Object { $_ -match 'level=(error|fatal)|^(ERRO|FATA)' } | Select-Object -Last 8)
        if ($errors.Count -eq 0) { $errors = @(Get-Content -LiteralPath $log | Select-Object -Last 8) }
        $errors | ForEach-Object { Write-Host "  $_" }
    }
    return $code
}

function Wait-Quiet {
    # Reset and cleanup must not race with load-test reservations: no k6 running on this machine or on Cloud Build
    # (an -InGcp build outlives this script after Ctrl+C or a closed window), and no request of the last run still being
    # processed by Cloud Run (60 s, its request timeout, after k6 or the build ended).
    if (Get-Process -Name k6 -ErrorAction SilentlyContinue) { throw 'k6 is still running: let it finish (or stop it) first.' }
    $running = @(Get-LoadTestBuilds -Ongoing)
    if ($running.Count -gt 0) {
        $ids = ($running | ForEach-Object { $_.id }) -join ' '
        throw "Load-test Cloud Build still running ($ids): let it finish, or stop it: gcloud builds cancel $ids --region=$Region"
    }
    $last = $null
    if (Test-Path $LastK6File) {
        $last = [DateTimeOffset]::Parse((Get-Content -LiteralPath $LastK6File -Raw).Trim(), [Globalization.CultureInfo]::InvariantCulture).UtcDateTime
    }
    foreach ($b in @(Get-LoadTestBuilds)) {
        if ($b.status -in $BuildRunning) { throw "Load-test Cloud Build $($b.id) is $($b.status): let it finish, or stop it: gcloud builds cancel $($b.id) --region=$Region" }
        if ($b.finishTime) {
            $finished = ConvertTo-UtcTime $b.finishTime
            if (-not $last -or $finished -gt $last) { $last = $finished }
        }
    }
    if ($last) {
        $wait = [int][Math]::Ceiling(($last.AddSeconds($QuietSeconds) - (Get-Date).ToUniversalTime()).TotalSeconds)
        if ($wait -gt 0) {
            Write-Host "  waiting $wait s: requests of the last k6 run may still be finishing on Cloud Run"
            Start-Sleep -Seconds $wait
        }
    }
}

# ---------------------------------------------------------------------------------------------------------------
# Cloud Build (-InGcp): k6 on a worker in $Region instead of this machine
# ---------------------------------------------------------------------------------------------------------------

function ConvertTo-UtcTime($Value) {
    # A time from gcloud JSON: a string in Windows PowerShell 5.1, already a DateTime in PowerShell 7.
    if ($Value -is [datetime]) { return $Value.ToUniversalTime() }
    return [DateTimeOffset]::Parse("$Value", [Globalization.CultureInfo]::InvariantCulture).UtcDateTime
}

function Get-LoadTestBuilds([switch]$Ongoing) {
    # The load-test builds (tag lt-gcp) in $Region: every running one (-Ongoing), else the 10 most recent. Throws when
    # Cloud Build cannot be asked: reset and cleanup must not assume that no load is running.
    $ErrorActionPreference = 'Continue'
    $listArgs = @('builds', 'list', "--region=$Region", "--project=$ProjectId", "--filter=tags:$BuildTag", '--format=json', '--quiet')
    $listArgs += $(if ($Ongoing) { '--ongoing' } else { '--limit=10' })
    $output = & gcloud @listArgs 2>&1
    if ($LASTEXITCODE -ne 0) {
        $errors = (@($output | Where-Object { $_ -is [System.Management.Automation.ErrorRecord] }) -join ' ').Trim()
        throw "Cannot list the load-test Cloud Builds ($errors): reset and cleanup must know that none is running."
    }
    $json = (@($output | Where-Object { $_ -isnot [System.Management.Automation.ErrorRecord] }) -join "`n").Trim()
    if ($json) { foreach ($b in ($json | ConvertFrom-Json)) { $b } }
}

function Get-BuildAccessProblems {
    # What -InGcp needs once: the bucket gs://$BuildBucket, and the Cloud Build service account allowed to read the
    # staged source (storage.objects.get) and to upload the results (storage.objects.create) in it. Read-only: checks the
    # account's own grants in the project and bucket IAM policies (not group, folder or organization grants, not deny
    # policies; the first run proves the rest). Returns the problems, each with the command that fixes it.
    $default = Get-GcloudJson builds get-default-service-account --region $Region
    if (-not ($default -and $default.serviceAccountEmail)) {
        return "Cannot read the Cloud Build default service account (gcloud builds get-default-service-account --region=$Region)."
    }
    $sa = ("$($default.serviceAccountEmail)" -split '/')[-1]
    $script:BuildAccount = $sa
    if (-not (Get-GcloudJson storage buckets describe "gs://$BuildBucket")) {
        return ("Bucket gs://$BuildBucket not found. Create it once ($Region, no public access, no soft delete: deleted tokens are gone):`n" +
            "    gcloud storage buckets create gs://$BuildBucket --project=$ProjectId --location=$Region --uniform-bucket-level-access --public-access-prevention --soft-delete-duration=0")
    }
    if ($sa -like '*@cloudbuild.gserviceaccount.com') { return }   # legacy Cloud Build account: storage access in its project by default
    $projectPolicy = Get-GcloudJson projects get-iam-policy $ProjectId
    $bucketPolicy = Get-GcloudJson storage buckets get-iam-policy "gs://$BuildBucket"
    if (-not $projectPolicy -or -not $bucketPolicy) {
        return "Cannot read the IAM policies of project $ProjectId and gs://${BuildBucket}: the access of $sa is unverified."
    }
    $member = "serviceAccount:$sa"
    $roles = @(@($projectPolicy.bindings) + @($bucketPolicy.bindings) | Where-Object { $_ -and @($_.members) -contains $member } |
        ForEach-Object { $_.role } | Sort-Object -Unique)
    $granted = @{}
    $ErrorActionPreference = 'Continue'
    foreach ($role in $roles) {
        # @(...) around the whole if: a one-element result would otherwise become a string, splatted character by character.
        $describe = @(if ($role -match '^projects/[^/]+/roles/(.+)$') { $Matches[1], "--project=$ProjectId" } else { $role })
        $json = & gcloud iam roles describe @describe --format=json 2>$null
        if ($LASTEXITCODE -ne 0) { return "Cannot read role $role (granted to $sa): its permissions are unverified." }
        foreach ($p in (($json -join "`n") | ConvertFrom-Json).includedPermissions) { $granted[$p] = $true }
    }
    foreach ($need in @(@('storage.objects.get', 'roles/storage.objectViewer', 'read the staged source'),
            @('storage.objects.create', 'roles/storage.objectCreator', 'upload the results'))) {
        if (-not $granted[$need[0]]) {
            "Cloud Build account $sa lacks $($need[0]) on gs://$BuildBucket (to $($need[2])). Grant it on the bucket only:`n" +
            "    gcloud storage buckets add-iam-policy-binding gs://$BuildBucket --member=$member --role=$($need[1])"
        }
    }
}

function Remove-BuildUpload([string]$Prefix) {
    # Deletes everything under $Prefix (staged scripts, users.json, results), then lists it again. Reports success only
    # when that listing worked and found nothing; returns $true in that case.
    $ErrorActionPreference = 'Continue'
    $null = & gcloud storage rm --recursive $Prefix "--project=$ProjectId" --quiet 2>&1
    $output = & gcloud storage ls "$Prefix/**" "--project=$ProjectId" 2>&1
    $code = $LASTEXITCODE
    $objects = @($output | Where-Object { $_ -isnot [System.Management.Automation.ErrorRecord] } | ForEach-Object { "$_".Trim() } | Where-Object { $_ -like 'gs://*' })
    $errors = (@($output | Where-Object { $_ -is [System.Management.Automation.ErrorRecord] }) -join ' ').Trim()
    if ($code -eq 0 -and $objects.Count -eq 0) { Write-Host "  uploaded files: none left under $Prefix"; return $true }
    if ($code -ne 0 -and $errors -match 'matched no objects') { Write-Host "  uploaded files: none left under $Prefix"; return $true }
    if ($code -ne 0 -and $errors -match '404|not found|does not exist') { Write-Host "  uploaded files: none (bucket gs://$BuildBucket does not exist)"; return $true }
    if ($objects.Count -gt 0) {
        Write-Host "  uploaded files NOT deleted: $($objects.Count) objects left under $Prefix. Delete them: gcloud storage rm --recursive $Prefix" -ForegroundColor Yellow
    } else {
        Write-Host "  uploaded files UNVERIFIED: listing $Prefix failed ($errors). Check: gcloud storage ls $Prefix/**" -ForegroundColor Yellow
    }
    return $false
}

function Stop-LoadTestBuild([string]$BuildId) {
    # Cancels a load-test build and waits up to 2 minutes until Cloud Build reports it stopped, so the load has really
    # ended. Reset and cleanup refuse while a load-test build still runs (Wait-Quiet).
    Write-Host "  cancelling Cloud Build $BuildId (the load must stop)"
    $ErrorActionPreference = 'Continue'
    $null = & gcloud builds cancel $BuildId "--region=$Region" "--project=$ProjectId" --quiet 2>&1
    $deadline = (Get-Date).AddMinutes(2)
    do {
        $b = Get-GcloudJson builds describe $BuildId --region $Region
        if ($b -and $b.status -notin $BuildRunning) { Write-Host "  Cloud Build $BuildId stopped: $($b.status)"; return }
        Start-Sleep -Seconds 3
    } while ((Get-Date) -lt $deadline)
    Write-Host "  could NOT confirm that Cloud Build $BuildId stopped; reset and cleanup refuse until it has. Check: gcloud builds describe $BuildId --region=$Region" -ForegroundColor Yellow
}

function Invoke-K6Build([string]$OutBase, [string]$Url, [int]$TimeoutSeconds) {
    # The k6 run (connect phase + measured window) on a Cloud Build worker in $Region (cloudbuild.yaml runs run-k6.sh). Uploads
    # only the k6 scripts and users.json, from a staging directory of this run's own, to a prefix of this run's own;
    # fetches the results from there. Whatever happens (failure, Ctrl+C): a build still running is cancelled and
    # confirmed stopped, then the staging directory and everything under the prefix are deleted.
    # Returns the k6 exit code (the benchmark verdict), or -1 when k6 reported none (the build itself failed).
    $runId = "$Name-$((Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss'))"
    $prefix = "gs://$BuildBucket/loadtest/$runId"
    $stage = Join-Path $PrivateDir "cloudbuild-$runId"      # inside .session/ (git-ignored), where the tokens already live
    $source = Join-Path $stage 'source'
    $download = Join-Path $stage 'download'
    $machine = if ($BuildMachine) { $BuildMachine } else { 'default (e2-standard-2)' }
    if (Test-Path $stage) { throw "$stage already exists: run again in a second." }
    $buildId = $null
    $build = $null
    try {
        # The staged source mirrors infra/load-test, so the script's import ../shared/... resolves on the worker too:
        #   gcp/sustained-load.js, shared/sustained-load-workload.js, run-k6.sh (the build step), users.json (tokens).
        New-Item -ItemType Directory -Force (Join-Path $source 'gcp'), (Join-Path $source 'shared'), $download | Out-Null
        Copy-Item -LiteralPath (Join-Path $Here 'sustained-load.js') -Destination (Join-Path $source 'gcp')
        Copy-Item -LiteralPath (Join-Path $Shared 'sustained-load-workload.js') -Destination (Join-Path $source 'shared')
        Copy-Item -LiteralPath (Join-Path $Here 'cloud-build\run-k6.sh') -Destination $source
        Copy-Item -LiteralPath $UsersFile -Destination (Join-Path $source 'users.json')
        # Upload exactly the staged files (without a .gcloudignore, gcloud derives one from .gitignore files).
        Set-Content -LiteralPath (Join-Path $source '.gcloudignore') -Value '.gcloudignore' -Encoding ascii
        $subs = @("_NAME=$Name", "_BASE_URL=$Url", "_RATE=$Rate", "_DURATION=$Duration", "_PRE_VUS=$PreVus", "_MAX_VUS=$MaxVus",
            "_OPEN_SECONDS=$OpenSeconds", "_CONNECT_SECONDS=$ConnectSeconds", "_RESULTS=$prefix/results/") -join ','
        $submit = @('builds', 'submit', $source, "--config=$(Join-Path $Here 'cloud-build\cloudbuild.yaml')", "--region=$Region",
            "--project=$ProjectId", "--gcs-source-staging-dir=$prefix/source", "--substitutions=$subs",
            "--timeout=${TimeoutSeconds}s", '--async', '--format=json')
        if ($BuildMachine) { $submit += "--machine-type=$BuildMachine" }
        Write-Host "== Cloud Build ($Region, machine $machine): uploading the k6 scripts and the load-test tokens to $prefix"
        $ErrorActionPreference = 'Continue'
        $submitted = & gcloud @submit        # stderr (upload progress, errors) goes straight to the console
        if ($LASTEXITCODE -ne 0) {
            $hint = if ($BuildMachine) {
                " If it says 'quota restrictions': this project may not use $BuildMachine in $Region. Run without -BuildMachine" +
                ' (2 vCPUs, about 500 requests/s at most), or run k6 from this machine on a wired connection (without -InGcp).'
            } else { '' }
            throw "gcloud builds submit failed (see above): nothing ran.$hint"
        }
        $created = (@($submitted) -join "`n") | ConvertFrom-Json
        $buildId = if ($created.id) { $created.id } else { $created.metadata.build.id }   # a build, or its operation
        if (-not $buildId) { throw "gcloud builds submit returned no build id: check that no load-test build runs: gcloud builds list --region=$Region --ongoing" }
        Write-Host "== Cloud Build $buildId started; k6 output follows (Ctrl+C cancels the build)"
        $previous = [Console]::OutputEncoding
        [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
        try { & gcloud builds log $buildId "--region=$Region" "--project=$ProjectId" --stream | ForEach-Object { Write-Host $_ } }
        finally { [Console]::OutputEncoding = $previous }
        $deadline = (Get-Date).AddSeconds($TimeoutSeconds + 300)
        while ($true) {   # the log stream can end early or be unavailable: wait for the build itself
            $build = Get-GcloudJson builds describe $buildId --region $Region
            if ($build -and $build.status -notin $BuildRunning) { break }
            if ((Get-Date) -gt $deadline) { throw "Cloud Build $buildId has not finished after its timeout." }
            Start-Sleep -Seconds 10
        }
        if ($build.status -eq 'SUCCESS') {
            Write-Host "== Cloud Build $buildId`: SUCCESS (the load generator ran and uploaded its results; the benchmark verdict is k6's)"
        } else {
            Write-Host "== Cloud Build $buildId`: $($build.status): the load generator did not complete (no benchmark verdict). Log: $($build.logUrl)" -ForegroundColor Yellow
        }
        $null = & gcloud storage cp --recursive "$prefix/results" $download "--project=$ProjectId" 2>&1
        # Files picked by name, wherever the artifact upload put them; nothing else leaves the download directory.
        $pattern = "^$([regex]::Escape($Name))\.(json|k6\.log|generator\.csv|k6api\.ndjson|dashboard\.html)$"
        $fetched = @(Get-ChildItem -LiteralPath $download -Recurse -File | Where-Object { $_.Name -match $pattern })
        foreach ($f in $fetched) { Copy-Item -LiteralPath $f.FullName -Destination (Join-Path $ResultsDir $f.Name) }
        if ($fetched.Count -eq 0) { Write-Host "  no results came back from $prefix/results" -ForegroundColor Yellow }
        $code = -1
        $envLines = @("cloud_build=$buildId status=$($build.status) region=$Region machine=$machine log=$($build.logUrl)")
        $windowFile = Get-ChildItem -LiteralPath $download -Recurse -File -Filter "$Name.window.txt" | Select-Object -First 1
        if ($windowFile) {
            $w = @{}
            foreach ($line in Get-Content -LiteralPath $windowFile.FullName) {
                $i = $line.IndexOf('=')
                if ($i -gt 0) { $w[$line.Substring(0, $i)] = $line.Substring($i + 1) }
            }
            if ("$($w['k6_exit_code'])" -match '^\d+$') { $code = [int]$w['k6_exit_code'] }
            $envLines = @("run_started=$($w['run_started'])", "run_ended=$($w['run_ended'])", "k6_exit_code=$code",
                "k6=$($w['k6_version']) on Cloud Build $Region, machine $machine") + $envLines
        }
        $envLines | Out-File -FilePath "$OutBase.env.txt" -Encoding utf8 -Append
        return $code
    } finally {
        if ($buildId -and -not ($build -and $build.status -notin $BuildRunning)) { Stop-LoadTestBuild $buildId }
        Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
        if (Test-Path $stage) { Write-Host "  could NOT delete the local staging copy $stage (it holds the tokens): delete it by hand" -ForegroundColor Yellow }
        $null = Remove-BuildUpload $prefix
        New-Item -ItemType Directory -Force $PrivateDir | Out-Null
        (Get-Date).ToUniversalTime().ToString('o') | Set-Content -LiteralPath $LastK6File -Encoding ascii
    }
}

function Get-Lot {
    # The lot as the application reports it (GET /api/spaces with a load-test token).
    $seeded = Read-UsersFile
    if (-not $seeded) { return $null }
    try {
        $board = Invoke-RestMethod -Uri "$($seeded.BaseUrl)/api/spaces" -Headers @{ Authorization = "Bearer $($seeded.FirstToken)" } -TimeoutSec 30
    } catch {
        if ("$($_.Exception.Message)" -match '\(401\)') {
            throw "The service rejected the load-test token (401 Unauthorized): the tokens are valid 12 h after seeding, until $($seeded.ExpiresAt). End the session with run-load-test.ps1 cleanup, then seed again."
        }
        throw
    }
    $reserved = @($board.spaces | Where-Object { $_.reserved }).Count
    return [pscustomobject]@{ Date = $board.date; Open = $board.open; OpensAt = $board.opensAt; Timezone = $board.timezone; Total = @($board.spaces).Count; Reserved = $reserved }
}

function Assert-EmptyLot([switch]$PassThru) {
    # Every opening race starts with all 80 spaces free, as the local test does. -PassThru: returns the lot (reset's summary).
    $lot = Get-Lot
    if (-not $lot) { throw 'No load-test users: use run-load-test.ps1 seed first.' }
    $state = "$($lot.Date): $($lot.Total - $lot.Reserved)/$($lot.Total) spaces free, reservation window open: $($lot.Open)"
    if (-not $lot.Open) { throw "$state. The window opens at $($lot.OpensAt) $($lot.Timezone): deploy with -Profiles gcp,demo, or run after the opening time." }
    if ($lot.Total -ne 80 -or $lot.Reserved -gt 0) {
        throw ("$state. Use run-load-test.ps1 reset. If spaces are still reserved after a reset, demo or teammate users hold them, " +
            "and the load test never removes their reservations: benchmark once the target date has moved on (midnight " +
            "$($lot.Timezone)) and tomorrow's lot is empty, and ask teammates not to reserve during the session.")
    }
    Write-Host "== Lot ready: $state" -ForegroundColor Green
    if ($PassThru) { return $lot }
}

# ---------------------------------------------------------------------------------------------------------------
# The bastion tunnel: psql to Cloud SQL, RESP to Memorystore
# ---------------------------------------------------------------------------------------------------------------

function Open-Tunnel([switch]$WithRedis) {
    # One IAP SSH tunnel through the existing bastion (it sits in the subnet Cloud Run uses), forwarding Cloud SQL and,
    # if asked, Memorystore to localhost. Nothing is installed on the bastion; no new GCP permission or setting.
    $sql = Get-GcloudJson sql instances describe $SqlInstance
    $sqlIp = (@($sql.ipAddresses) | Where-Object { $_.type -eq 'PRIVATE' } | Select-Object -First 1).ipAddress
    if (-not $sqlIp) { throw "No private IP found for $SqlInstance." }
    $forwards = @('-L', "${SqlPort}:${sqlIp}:5432")
    $target = "Cloud SQL $sqlIp`:5432 -> localhost:$SqlPort"
    if ($WithRedis) {
        $redis = Get-GcloudJson redis instances describe $RedisInstance --region $Region
        if (-not $redis) { throw "Memorystore $RedisInstance not found." }
        $forwards += @('-L', "${RedisPort}:$($redis.host):$($redis.port)")
        $target += ", Redis $($redis.host):$($redis.port) -> localhost:$RedisPort"
    }
    $gcloudCmd = (Get-Command gcloud.cmd -ErrorAction Stop).Source
    Write-Host "  IAP SSH tunnel through $Bastion`: $target"
    $script:Tunnel = Start-Process -FilePath $gcloudCmd -PassThru -WindowStyle Hidden -ArgumentList (@(
        'compute', 'ssh', $Bastion, "--zone=$BastionZone", '--tunnel-through-iap', "--project=$ProjectId", '--', '-N') + $forwards)
    $deadline = (Get-Date).AddSeconds(60)
    while ($true) {
        if ($script:Tunnel.HasExited) {
            throw "The SSH tunnel stopped. Run once interactively: gcloud compute ssh $Bastion --zone=$BastionZone --tunnel-through-iap --command=`"echo ok`""
        }
        try { (New-Object System.Net.Sockets.TcpClient('127.0.0.1', $SqlPort)).Dispose(); break } catch { Start-Sleep -Milliseconds 500 }
        if ((Get-Date) -gt $deadline) {
            Close-Tunnel
            throw "The SSH tunnel did not open within 60 s. Run once interactively: gcloud compute ssh $Bastion --zone=$BastionZone --tunnel-through-iap --command=`"echo ok`""
        }
    }
}

function Close-Tunnel {
    if ($script:Tunnel) {
        & taskkill /PID $script:Tunnel.Id /T /F *> $null
        $script:Tunnel = $null
    }
}

function Invoke-Psql([string]$File) {
    # One SQL file through the tunnel as parking_app (password from Secret Manager, passed to psql only); rows as objects.
    if (-not $script:DbPassword) { $script:DbPassword = Read-SecretValue $DbPasswordSecret }
    $psql = Find-Psql
    $connection = "host=127.0.0.1 port=$SqlPort dbname=parking user=parking_app sslmode=require connect_timeout=15"
    $env:PGPASSWORD = $script:DbPassword
    try {
        $ErrorActionPreference = 'Continue'
        # -A: unaligned output, '|' between fields (psql's default separator); header line, no row-count footer.
        $output = & $psql $connection -X -q -A -P footer=off -v ON_ERROR_STOP=1 -f (Join-Path $Here $File) 2>&1
        $code = $LASTEXITCODE
    } finally {
        Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
    }
    $lines = @($output | Where-Object { $_ -isnot [System.Management.Automation.ErrorRecord] } | ForEach-Object { "$_" } | Where-Object { $_ })
    if ($code -ne 0) {
        $errors = @($output | Where-Object { $_ -is [System.Management.Automation.ErrorRecord] } | ForEach-Object { "$_" }) -join "`n"
        throw "psql $File failed (exit code $code):`n$errors"
    }
    $rows = @()
    if ($lines.Count -gt 0) {
        $columns = $lines[0] -split '\|'
        foreach ($line in ($lines | Select-Object -Skip 1)) {
            $values = $line -split '\|'
            $o = [ordered]@{}
            for ($i = 0; $i -lt $columns.Count; $i++) { $o[$columns[$i]] = $values[$i] }
            $rows += [pscustomobject]$o
        }
    }
    return , $rows
}

function Send-RedisCommand($Stream, [string[]]$Parts) {
    # RESP request; every reply used here (+OK, +PONG, :n, -ERR) is a single line.
    $request = "*$($Parts.Count)`r`n"
    foreach ($p in $Parts) { $request += "`$$([System.Text.Encoding]::UTF8.GetByteCount($p))`r`n$p`r`n" }
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($request)
    $Stream.Write($bytes, 0, $bytes.Length)
    $reply = New-Object System.Text.StringBuilder
    while ($true) {
        $b = $Stream.ReadByte()
        if ($b -lt 0) { throw 'Redis closed the connection.' }
        if ($b -eq 10) { break }
        if ($b -ne 13) { [void]$reply.Append([char]$b) }
    }
    return $reply.ToString()
}

function Invoke-Redis($Commands) {
    # Runs the given commands (each one a string array) through the open tunnel after AUTH (string from Secret Manager,
    # never printed).
    $client = New-Object System.Net.Sockets.TcpClient('127.0.0.1', $RedisPort)
    try {
        $client.ReceiveTimeout = 10000
        $stream = $client.GetStream()
        if ((Send-RedisCommand $stream @('AUTH', (Read-SecretValue $RedisSecret))) -ne '+OK') { throw 'Redis refused the AUTH string (is secret redis-password up to date?).' }
        foreach ($c in $Commands) {
            $reply = Send-RedisCommand $stream $c
            Write-Host "  redis: $($c -join ' ') -> $reply"
            if ($reply -like '-*') { throw "Redis error: $reply" }
        }
    } finally {
        $client.Dispose()
    }
}

function Update-Revision([string]$Min = '') {
    # Running instances keep a sold-out date in memory (ReservationStateCache, no API to clear it): only new instances
    # forget it. A new revision with the same image and settings replaces them; traffic moves once the new instances
    # are ready (no downtime) and old instances finish their requests. Only an env var changes: CPU, memory and the
    # maximum of 10 instances stay as deployed, within the regional quotas (20 vCPUs, 10 instances with Direct VPC
    # egress). Safe at any minimum instances: old + new instances are at most 2 x 10, the overlap deploy-cloud-run.ps1 already
    # fits into Cloud SQL (2 x 10 x 10 + 10 = 210 <= 300).
    # -Min (reset -MinInstances): the service-level minimum changes in the same update, so still one new revision.
    $stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMddHHmmss')
    $minArgs = @()
    if ($Min -ne '') { $minArgs = @('--min', $Min) }
    Write-Host "  new revision of $Service (same image and settings, LOADTEST_RESET=$stamp$(if ($Min -ne '') { ", service-level minimum instances $Min" })) to replace the instances"
    $ErrorActionPreference = 'Continue'
    & gcloud run services update $Service --region $Region --project $ProjectId --update-env-vars "LOADTEST_RESET=$stamp" @minArgs --quiet
    if ($LASTEXITCODE -ne 0) { throw 'gcloud run services update failed: run the same run-load-test.ps1 command again.' }
    $script:RevisionReplaced = $true
}

function Set-MinInstances([int]$Min) {
    # Service-level minimum only (deploy-cloud-run.ps1 keeps the minimum at service level): no new revision. reset uses
    # it when -MinInstances changes the minimum but no revision replacement was needed.
    Write-Host "  service-level minimum instances -> $Min (no new revision)"
    $ErrorActionPreference = 'Continue'
    & gcloud run services update $Service --region $Region --project $ProjectId --min $Min --quiet
    if ($LASTEXITCODE -ne 0) { throw "gcloud run services update --min $Min failed: run the same reset command again (the database step finds nothing more to remove)." }
}

function Reset-ReservationCache([string]$DatesCsv, [string]$Min = '') {
    # After load-test reservations were deleted in PostgreSQL: delete the Redis reservation cache of their dates (it only
    # ever adds entries; it is rebuilt from PostgreSQL on the next read) - not FLUSHDB, so the locks and the permit
    # semaphore of anybody reserving right now stay intact - then replace the instances. Requires an open tunnel to Redis.
    # -Min: passed to Update-Revision (reset -MinInstances).
    $dates = @(@("$DatesCsv" -split ',') + @(if (Test-Path $PendingCacheFile) { Get-Content -LiteralPath $PendingCacheFile }) |
        Where-Object { $_ } | Sort-Object -Unique)
    if ($dates.Count -eq 0) {
        Write-Host '  no load-test reservation was removed: Redis cache and instances are left as they are'
        return
    }
    $dates | Set-Content -LiteralPath $PendingCacheFile -Encoding ascii   # finished on a re-run if anything below fails
    $commands = @($dates | ForEach-Object { , @('DEL', "parking:reservations:$_") })
    Invoke-Redis $commands
    $script:ClearedDates = $dates
    Update-Revision $Min
    Remove-Item -LiteralPath $PendingCacheFile -Force
}

function Get-Fingerprint($CheckRows) {
    $f = [ordered]@{}
    foreach ($r in $CheckRows) { if ($r.item -like 'other *') { $f[$r.item] = $r.value } }
    return $f
}

function Compare-Fingerprint($CheckRows) {
    # The demo/teammate data must be exactly as before seeding.
    if (-not (Test-Path $FingerprintFile)) { return 'demo data check: no fingerprint saved (seed saves one)' }
    $before = Get-Content -LiteralPath $FingerprintFile -Raw | ConvertFrom-Json
    $now = Get-Fingerprint $CheckRows
    $diff = @()
    foreach ($k in $now.Keys) { if ("$($before.$k)" -ne "$($now[$k])") { $diff += "$k $($before.$k) -> $($now[$k])" } }
    if ($diff.Count -eq 0) { return 'demo data check: UNCHANGED since seeding (other users, vehicles, reservations, ledger, balances)' }
    return "demo data check: CHANGED since seeding: $($diff -join '; ') (expected only if somebody used the demo meanwhile)"
}

# ---------------------------------------------------------------------------------------------------------------
# Actions
# ---------------------------------------------------------------------------------------------------------------

function Invoke-Preflight {
    Write-Host "== gcloud: account $(Get-NativeText gcloud config get-value account), project $ProjectId"
    $k6 = Get-Command k6 -ErrorAction SilentlyContinue
    Write-Host "== k6: $(if ($k6) { Get-NativeText k6 version } else { 'NOT INSTALLED: winget install k6 --source winget' })"
    try { Write-Host "== psql: $(Find-Psql)" } catch { Write-Host "== psql: $($_.Exception.Message)" -ForegroundColor Yellow }

    $svc = Get-ServiceInfo
    Write-Host "== Cloud Run $Service"
    Write-Host "    $($svc.Url), revision $($svc.Revision), profiles $($svc.Env['SPRING_PROFILES_ACTIVE'])"
    Write-Host "    $($svc.Cpu) vCPU, $($svc.Memory), concurrency $($svc.Concurrency), instances min $($svc.Min) max $($svc.Max) (revision level: $($svc.RevisionMin)/$($svc.RevisionMax)), CPU throttling $($svc.CpuThrottle)"
    Write-Host "    M3 deployed (REDIS_ADDRESS set): $($svc.Env.ContainsKey('REDIS_ADDRESS')); DB_POOL_SIZE=$($svc.Env['DB_POOL_SIZE']), permits=$($svc.Env['PARKING_CONCURRENCY_RESERVATIONPERMITS_PERMITS'])"
    Write-Host "== Cloud SQL $SqlInstance`: $(Get-SqlSummary)"
    $redisSummary = Get-RedisSummary
    Write-Host "== Memorystore $RedisInstance`: $redisSummary"
    Write-Host "== Cloud Build for run -InGcp ($Region, bucket gs://$BuildBucket)"
    $problems = @(Get-BuildAccessProblems)
    if ($script:BuildAccount) { Write-Host "    build service account: $script:BuildAccount" }
    if ($problems.Count -eq 0) { Write-Host '    ready: the account can read the staged source and upload the results (project and bucket IAM)' }
    $problems | ForEach-Object { Write-Host "    $_" -ForegroundColor Yellow }

    Write-Host "== Through the bastion (read-only)"
    $hasPsql = $true
    try { $null = Find-Psql } catch { $hasPsql = $false }
    if (-not $hasPsql) {
        Write-Host '    skipped: install psql first (prerequisites)' -ForegroundColor Yellow
    } else {
        try {
            Open-Tunnel -WithRedis:($redisSummary -ne 'not found')
            Write-Host (Format-Rows (Invoke-Psql 'check-test-data.sql'))
            if ($redisSummary -ne 'not found') { Invoke-Redis @(, @('PING')) }
        } catch {
            Write-Host "    $($_.Exception.Message)" -ForegroundColor Yellow
        } finally {
            Close-Tunnel
        }
    }

    Write-Host "== Load-test users ($UsersFile)"
    $seeded = Read-UsersFile
    if (-not $seeded) { Write-Host '    none: use run-load-test.ps1 seed'; return }
    $left = ([DateTimeOffset]::Parse($seeded.ExpiresAt, [Globalization.CultureInfo]::InvariantCulture) - [DateTimeOffset]::UtcNow).TotalHours
    Write-Host ("    batch {0}: {1} users on {2}; tokens valid for {3:N1} more hours" -f $seeded.Tag, $seeded.Count, $seeded.BaseUrl, $left)
    try { Assert-EmptyLot } catch { Write-Host "== Lot NOT ready: $($_.Exception.Message)" -ForegroundColor Yellow }
}

function Invoke-Seed {
    Assert-K6
    $url = Resolve-BaseUrl
    if (Test-Path $UsersFile) { throw "$UsersFile exists: the session already has users (run-load-test.ps1 cleanup ends a session)." }
    Open-Tunnel
    try { $check = Invoke-Psql 'check-test-data.sql' } finally { Close-Tunnel }
    $ltUsers = ($check | Where-Object { $_.item -eq 'load-test users' }).value
    if ([int]$ltUsers -gt 0) { throw "$ltUsers load-test users are still in the database: use run-load-test.ps1 cleanup first." }
    New-Item -ItemType Directory -Force $PrivateDir, $ResultsDir | Out-Null
    (Get-Fingerprint $check) | ConvertTo-Json | Set-Content -LiteralPath $FingerprintFile -Encoding utf8
    $tag = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss')
    Write-Host "== Seeding $Users users (batch $tag, $SeedBatch in parallel) on $url"
    Write-Host '   registration runs BCrypt + Cloud KMS per user: more instances seed faster (--min 8)'
    $code = Invoke-K6 'seed-test-users.js' (Join-Path $ResultsDir "seed-$tag") @{
        BASE_URL = $url; USERS = $Users; SEED_BATCH = $SeedBatch; SEED_TAG = $tag; USERS_FILE = (ConvertTo-K6Path $UsersFile) } -NoSummaryExport
    # Not "$users": PowerShell names ignore case, so it would overwrite the -Users parameter it is compared with.
    $seeded = Read-UsersFile
    if ($code -ne 0 -or -not $seeded -or $seeded.Count -ne $Users) {
        throw "Seeding failed (k6 exit code $code). Partly created users are removed by: run-load-test.ps1 cleanup"
    }
    Write-Host "== Seeded $($seeded.Count) users; tokens valid until $($seeded.ExpiresAt)."
    try { Assert-EmptyLot } catch { Write-Host "== Lot NOT ready: $($_.Exception.Message)" -ForegroundColor Yellow }
}

function Get-InstanceSettings($Svc) {
    # The service's minimum and maximum instances, and the minimum reset should leave (-MinInstances, validated here,
    # before reset changes anything). deploy-cloud-run.ps1 sets both at service level and the maximum also per revision;
    # a revision-level minimum is normally cleared, but if one is set, the larger of the two is what must be running.
    $current = if ("$($Svc.Min)" -match '^\d+$') { [int]$Svc.Min } else { 0 }
    $revisionMin = if ("$($Svc.RevisionMin)" -match '^\d+$') { [int]$Svc.RevisionMin } else { 0 }
    $maxes = @(@($Svc.Max, $Svc.RevisionMax) | Where-Object { "$_" -match '^\d+$' } | ForEach-Object { [int]$_ })
    $max = if ($maxes.Count -gt 0) { [int]($maxes | Measure-Object -Minimum).Minimum } else { $null }
    $requested = $current
    if ($MinInstances -ne '') {
        $requested = [int]$MinInstances   # format checked by Invoke-Reset
        if ($null -ne $max -and $requested -gt $max) {
            throw "-MinInstances $requested exceeds the maximum instances of $Service ($max). Nothing was changed."
        }
    }
    return [pscustomobject]@{
        Current = $current; Requested = $requested; Change = ($requested -ne $current); Max = $max
        RevisionMin = $revisionMin; Required = [Math]::Max($requested, $revisionMin)
    }
}

function Get-ServingRevision($Svc) {
    # The revision reset prepared: the latest ready one, created last and receiving 100% of the traffic.
    if ($Svc.LatestCreated -and $Svc.LatestCreated -ne $Svc.Revision) {
        throw "The latest revision $($Svc.LatestCreated) is not ready (latest ready: $($Svc.Revision)). See: gcloud run revisions describe $($Svc.LatestCreated) --region $Region"
    }
    $shares = @{}
    foreach ($t in $Svc.Traffic) {
        if (-not $t -or -not $t.percent) { continue }
        $name = $t.revisionName
        if (-not $name -and $t.latestRevision) { $name = $Svc.Revision }   # an entry "latest revision" without its name
        if ($name) { $shares[$name] = [int]$shares[$name] + [int]$t.percent }
    }
    if ([int]$shares[$Svc.Revision] -ne 100) {
        $split = (@($shares.Keys | Sort-Object | ForEach-Object { "$_ $($shares[$_])%" }) -join ', ')
        throw ("Revision $($Svc.Revision) does not receive 100% of the traffic ($split), so the load test would not reach only " +
            "its instances; route all traffic to it first (gcloud run services update-traffic $Service --to-latest --region $Region)")
    }
    return $Svc.Revision
}

function Get-RevisionInstanceCount([string]$Revision, [datetime]$NotBefore, [string]$Token) {
    # The newest 1-minute Cloud Monitoring point of the revision's instance count (active + idle), or $null. Only this
    # revision's series (old revisions' instances still idling are not counted), only minutes ending after $NotBefore
    # (the new revision's creation, or the minimum change) and at most $InstanceSampleMaxAge old. ALIGN_MIN per state:
    # a minute with two samples counts its lower value, so a transition is never counted twice.
    $now = (Get-Date).ToUniversalTime()
    $oldest = $now.AddSeconds(-$InstanceSampleMaxAge)
    if ($NotBefore -gt $oldest) { $oldest = $NotBefore }
    $to = $now.Date.AddMinutes([Math]::Floor($now.TimeOfDay.TotalMinutes))        # whole minutes, as the run's monitoring
    $from = $oldest.Date.AddMinutes([Math]::Floor($oldest.TimeOfDay.TotalMinutes))
    if ($to -le $oldest) { return $null }   # no minute has ended since $NotBefore
    $filter = "resource.type=`"cloud_run_revision`" AND resource.labels.service_name=`"$Service`" AND resource.labels.revision_name=`"$Revision`" AND metric.type=`"run.googleapis.com/container/instance_count`""
    $latest = $null
    foreach ($s in (Get-TimeSeries $filter 'ALIGN_MIN' 'REDUCE_SUM' @('resource.labels.revision_name') $from $to $Token)) {
        if ("$($s.resource.labels.revision_name)" -ne $Revision) { continue }
        foreach ($p in @($s.points)) {
            $end = ConvertTo-UtcTime $p.interval.endTime
            if ($end -le $oldest -or $end -gt $now) { continue }
            $v = if ($null -ne $p.value.int64Value) { [double]$p.value.int64Value } elseif ($null -ne $p.value.doubleValue) { [double]$p.value.doubleValue } else { $null }
            if ($null -eq $v) { continue }
            if (-not $latest -or $end -gt $latest.End) { $latest = [pscustomobject]@{ Count = [int][Math]::Floor($v); End = $end } }
        }
    }
    return $latest
}

function Format-Minute([datetime]$EndUtc) {
    # A 1-minute point as local clock time, e.g. "07:31-07:32".
    $end = $EndUtc.ToLocalTime()
    return "$($end.AddMinutes(-1).ToString('HH:mm'))-$($end.ToString('HH:mm'))"
}

function Wait-RevisionInstances([string]$Revision, [int]$Required, [datetime]$NotBefore) {
    # Polls Cloud Monitoring every $InstancePollSeconds, at most $InstanceWaitSeconds, until the revision's instance count
    # reaches $Required. An indirect, delayed indicator: instances that exist for Cloud Run, not a proof that each one
    # has finished starting the application. Returns what was observed; never sends traffic to the service.
    Write-Host '== Waiting for Cloud Run instances'
    Write-Host "   Revision           : $Revision"
    Write-Host "   Required instances : $Required"
    Write-Host "   (Cloud Monitoring: this revision's instances, active + idle, per minute; only minutes ending after $($NotBefore.ToLocalTime().ToString('HH:mm:ss')) and at most $([int]($InstanceSampleMaxAge / 60)) min old; data arrive 1-3 min late)"
    Write-Host ''
    $r = [pscustomobject]@{ Reached = $false; Count = $null; End = $null; Error = ''; Fatal = $false }
    $deadline = (Get-Date).ToUniversalTime().AddSeconds($InstanceWaitSeconds)
    $shown = ''   # a line is printed when it changes (polls every 30 s, a new minute about every 60 s)
    while ($true) {
        $token = Get-NativeText gcloud auth print-access-token
        if (-not $token) { $r.Error = 'gcloud returned no access token (sign in again: gcloud auth login)'; $r.Fatal = $true; break }
        try {
            $p = Get-RevisionInstanceCount $Revision $NotBefore $token
            $r.Error = ''
            $line = '   Waiting for monitoring data (no fresh minute of this revision yet)'
            if ($p) {
                $r.Count = $p.Count; $r.End = $p.End
                $line = '   Observed instances : {0}/{1}   (minute {2})' -f $p.Count, $Required, (Format-Minute $p.End)
            }
            if ($line -ne $shown) { Write-Host $line; $shown = $line }
            if ($p -and $p.Count -ge $Required) { $r.Reached = $true; break }
        } catch {
            $r.Error = $_.Exception.Message
            if ($r.Error -match '401|403|Unauthorized|Forbidden|UNAUTHENTICATED|PERMISSION_DENIED') { $r.Fatal = $true; break }
            Write-Host "   Monitoring query failed, retrying in $InstancePollSeconds s: $($r.Error)" -ForegroundColor Yellow
        }
        if ((Get-Date).ToUniversalTime().AddSeconds($InstancePollSeconds) -gt $deadline) { break }
        Start-Sleep -Seconds $InstancePollSeconds
    }
    Write-Host ''
    if ($r.Reached) { Write-Host '   Minimum instance count reached (as reported by Cloud Monitoring).' -ForegroundColor Green }
    return $r
}

function Invoke-Reset {
    # 1. Settings, validated before anything changes; 2. the reset itself (unchanged: SQL, Redis, new revision, checks);
    # 3. the instance wait for the revision that now serves; 4. the summary. -InstancesOnly: 1, the read-only checks, 3, 4.
    if ($MinInstances -ne '' -and $MinInstances -notmatch '^\d+$') {
        throw "-MinInstances must be a whole number from 0 to the maximum instances, not '$MinInstances'. Nothing was changed."
    }
    if ($InstancesOnly -and $MinInstances -ne '') {
        throw '-InstancesOnly changes nothing: use reset -MinInstances N (a full reset) to change the minimum.'
    }
    # reset prepares a load test: without valid load-test tokens its lot check (and the test) cannot work. Checked
    # before anything changes.
    $seeded = Read-UsersFile
    if (-not $seeded) { throw 'No load-test users: use run-load-test.ps1 seed first. Nothing was changed.' }
    $expires = [DateTimeOffset]::Parse($seeded.ExpiresAt, [Globalization.CultureInfo]::InvariantCulture)
    $minutesLeft = ($expires - [DateTimeOffset]::UtcNow).TotalMinutes
    if ($minutesLeft -le 0) {
        throw "The load-test tokens expired at $($expires.ToLocalTime().ToString('yyyy-MM-dd HH:mm')) (12 h after seeding). End the session with run-load-test.ps1 cleanup, then seed again. Nothing was changed."
    }
    if ($minutesLeft -lt 30) {
        Write-Host ("  note: the load-test tokens expire in {0:N0} min ({1:HH:mm}); a benchmark needs about 10 min after reset" -f $minutesLeft, $expires.ToLocalTime()) -ForegroundColor Yellow
    }
    if ($InstancesOnly) {
        Write-Host '== Reset, instances only: no database, Redis or revision change; read-only checks, then the instance wait.'
    } else {
        Write-Host '== Reset: remove the load-test reservations (and refund them), clear their Redis cache, replace the instances.'
        Write-Host '   Users, vehicles, deposits and tokens stay. Demo, teammate and smoke-test rows are never selected (reset-test-data.sql).'
    }
    $plan = Get-InstanceSettings (Get-ServiceInfo)
    Write-Host '== Reset configuration'
    Write-Host "   Current minimum instances   : $($plan.Current)"
    Write-Host "   Requested minimum instances : $($plan.Requested)$(if ($plan.Change) { ' (changes with this reset)' } else { ' (unchanged)' })"
    Write-Host "   Maximum instances           : $(if ($null -ne $plan.Max) { $plan.Max } else { 'not set (Cloud Run default)' })"
    if ($plan.RevisionMin -gt 0) { Write-Host "   Revision-level minimum      : $($plan.RevisionMin) (the larger minimum applies: $($plan.Required) required)" }

    $script:ClearedDates = @(); $script:RevisionReplaced = $false
    $result = $null; $minChangedAt = $null
    if (-not $InstancesOnly) { Wait-Quiet }
    New-Item -ItemType Directory -Force $PrivateDir | Out-Null
    Open-Tunnel -WithRedis:(-not $InstancesOnly)
    try {
        if (-not $InstancesOnly) {
            $result = Invoke-Psql 'reset-test-data.sql'
            Write-Host (Format-Rows $result)
            Reset-ReservationCache $result[0].reservation_dates $(if ($plan.Change) { "$($plan.Requested)" } else { '' })
            if ($plan.Change -and -not $script:RevisionReplaced) {
                Set-MinInstances $plan.Requested
                $minChangedAt = (Get-Date).ToUniversalTime()
            }
        }
        $check = Invoke-Psql 'check-test-data.sql'
        Write-Host (Format-Rows $check)
        $demo = Compare-Fingerprint $check
        Write-Host $demo
    } finally {
        Close-Tunnel
    }
    $lot = Assert-EmptyLot -PassThru

    # What is already done, from the results above (also shown if the instance wait does not succeed).
    $left = "$(($check | Where-Object { $_.item -eq 'load-test reservations' }).value)"
    $dbClean = ($left -eq 'none')
    $done = [ordered]@{}
    if ($InstancesOnly) {
        $done['Database reset'] = if ($dbClean) { 'VERIFIED (no load-test reservations; cleanup not repeated)' } else { "NOT CLEAN (load-test reservations: $left)" }
        $done['Wallet refunds'] = 'not repeated'
        $done['Redis cache reset'] = 'not repeated'
    } else {
        $removed = [int]$result[0].reservations_removed
        $done['Database reset'] = if (-not $dbClean) { "NOT CLEAN ($removed removed, still left: $left)" } elseif ($removed -gt 0) { "DONE ($removed load-test reservations removed, none left)" } else { 'DONE (no load-test reservations to remove, none left)' }
        $done['Wallet refunds'] = if ([int]$result[0].charges_removed -gt 0) { "DONE ($($result[0].charges_removed) charges removed, $($result[0].wallets_refunded) wallets refunded)" } else { 'none needed' }
        $done['Redis cache reset'] = if ($script:ClearedDates.Count -gt 0) { "DONE ($(@($script:ClearedDates | ForEach-Object { "parking:reservations:$_" }) -join ', '))" } else { 'not needed (no reservation dates)' }
    }
    $done['Demo data'] = if ($demo -match 'UNCHANGED') { 'UNCHANGED' } elseif ($demo -match 'no fingerprint') { 'not checked (no fingerprint saved)' } else { 'CHANGED since seeding (see above)' }
    $done['Available spaces'] = "$($lot.Total - $lot.Reserved)/$($lot.Total) ($($lot.Date))"
    $done['Reservation window'] = if ($lot.Open) { 'OPEN' } else { 'CLOSED' }

    # The instance wait, for the revision that receives the traffic now.
    $wait = $null; $failure = ''; $revision = ''
    $done['Cloud Run revision'] = 'not checked'   # replaced below; keeps the summary's order
    $done['Minimum instances'] ="$($plan.Requested)$(if ($plan.Change) { " (was $($plan.Current))" })$(if ($plan.RevisionMin -gt 0) { "; revision level $($plan.RevisionMin)" })"
    try {
        $svc = Get-ServiceInfo
        $done['Cloud Run revision'] = "$($svc.Revision) ($(if ($script:RevisionReplaced) { 'new' } else { 'unchanged' }))"
        $revision = Get-ServingRevision $svc
        # Only minutes after the revision was created (or after the minimum changed) count. Without a creation time:
        # only minutes after now (stricter, never looser).
        $meta = (Get-GcloudJson run revisions describe $revision --region $Region).metadata
        $created = if ($meta -and $meta.creationTimestamp) { ConvertTo-UtcTime $meta.creationTimestamp } else { (Get-Date).ToUniversalTime() }
        $notBefore = if ($minChangedAt -and $minChangedAt -gt $created) { $minChangedAt } else { $created }
        $done['Cloud Run revision'] = "$revision ($(if ($script:RevisionReplaced) { 'new' } else { 'unchanged' }), 100% of traffic)"
        if ($plan.Required -eq 0) {
            Write-Host '== Minimum instances 0: no instance wait (Cloud Run starts instances on demand)'
        } else {
            $wait = Wait-RevisionInstances $revision $plan.Required $notBefore
            if (-not $wait.Reached) { $failure = if ($wait.Error) { "failed: $($wait.Error.TrimEnd('.'))" } else { "timed out after $InstanceWaitSeconds s" } }
        }
    } catch {
        $failure = "failed: $($_.Exception.Message.TrimEnd('.'))"
    }
    $observed = if ($plan.Required -eq 0) { 'not checked (minimum 0)' }
        elseif ($wait -and $null -ne $wait.Count) { "$($wait.Count)/$($plan.Required) (Cloud Monitoring, minute $(Format-Minute $wait.End))" }
        elseif ($wait) { "none: no fresh Cloud Monitoring data for $revision" }
        else { 'not checked (the instance check could not start)' }

    $ok = (-not $failure) -and $dbClean -and $lot.Open
    Write-Host ''
    Write-Host $(if ($ok) { '== RESET COMPLETED' } else { '== RESET NOT COMPLETE' }) -ForegroundColor $(if ($ok) { 'Green' } else { 'Yellow' })
    foreach ($k in $done.Keys) { Write-Host ('   {0,-19} : {1}' -f $k, $done[$k]) }
    Write-Host ('   {0,-19} : {1}' -f 'Observed instances', $observed)
    Write-Host ('   {0,-19} : {1}' -f 'Maximum instances', $(if ($null -ne $plan.Max) { $plan.Max } else { 'not set' }))
    Write-Host ''
    if ($ok) { Write-Host '   Ready for load testing.' -ForegroundColor Green; return }
    if (-not $dbClean) {
        Write-Host '   Load-test reservations are still in the database (was a load test running?): run reset again.' -ForegroundColor Yellow
        exit 1
    }
    Write-Host "   Instance check $failure. The steps listed above are done." -ForegroundColor Yellow
    if ($wait -and $wait.Fatal) { Write-Host '   If gcloud asked you to sign in: gcloud auth login' -ForegroundColor Yellow }
    Write-Host '   Finish the instance check (no database cleanup, no new revision):' -ForegroundColor Yellow
    Write-Host '     .\infra\load-test\gcp\run-load-test.ps1 reset -InstancesOnly' -ForegroundColor Yellow
    exit $(if ($failure -like 'timed out*') { 2 } else { 3 })
}

function Invoke-Verify([string]$OutFile = '', [switch]$Quiet) {
    # -Quiet (run): the tables go to $OutFile only; the console shows the two result lines.
    if (-not $Quiet) { Write-Host '== Money and booking audit (booking-audit.sql, read-only)' }
    Open-Tunnel
    try {
        $audit = Invoke-Psql '..\shared\booking-audit.sql'   # Invoke-Psql resolves it from this folder
        $check = Invoke-Psql 'check-test-data.sql'
    } finally {
        Close-Tunnel
    }
    $violations = 0
    foreach ($r in $audit) { $violations += [int]$r.violations }
    $lines = @(
        (Format-Rows $audit),
        "database audit: $(if ($violations -eq 0) { 'CONSISTENT (0 violations)' } else { "INCONSISTENT ($violations violations)" })",
        '',
        (Format-Rows $check),
        (Compare-Fingerprint $check))
    if ($Quiet) { $lines | Where-Object { $_ -match '^(database audit|demo data check)' } | ForEach-Object { Write-Host "== $_" } }
    else { $lines | ForEach-Object { Write-Host $_ } }
    if ($OutFile) { $lines | Out-File -FilePath $OutFile -Encoding utf8 }
}

function Invoke-Run {
    if (-not $Name) { throw 'run needs a NAME, e.g.: run-load-test.ps1 run gcp-1500' }
    if ($InGcp) {
        if ($Name -notmatch '^[A-Za-z0-9._-]+$') { throw 'With -InGcp, NAME may only contain letters, digits, ".", "_" and "-" (it names the files on Cloud Build).' }
        $problems = @(Get-BuildAccessProblems)
        if ($problems.Count -gt 0) { throw "run -InGcp is not set up yet:`n$($problems -join "`n")" }
        $running = @(Get-LoadTestBuilds -Ongoing)
        if ($running.Count -gt 0) {
            $ids = ($running | ForEach-Object { $_.id }) -join ' '
            throw "A load-test Cloud Build is still running ($ids): let it finish, or stop it: gcloud builds cancel $ids --region=$Region"
        }
    } else {
        Assert-K6
    }
    $svc = Get-ServiceInfo   # once: the URL and the settings recorded in env.txt
    $url = if ($BaseUrl) { $BaseUrl.TrimEnd('/') } else { $svc.Url }
    $seeded = Read-UsersFile
    if (-not $seeded) { throw 'No load-test users: use run-load-test.ps1 seed first.' }
    New-Item -ItemType Directory -Force $ResultsDir | Out-Null
    $out = Join-Path $ResultsDir $Name
    if (Test-Path "$out.json") { throw "gcp/results/$Name.json exists: choose another NAME." }
    $runSeconds = ConvertTo-Seconds $Duration
    if ($ConnectSeconds -lt 1) { throw '-ConnectSeconds must be at least 1: the VUs open their connections in it (all at once, they failed with EOF errors).' }
    # VU limits: concurrent requests = rate x latency (Little's law), so they depend on the service's latency; the time
    # series and the report show the peak of active VUs and the drops, to size them from measurements.
    if ($PreVus -lt 1 -or $MaxVus -lt $PreVus) { throw "-MaxVus ($MaxVus) must be at least -PreVus ($PreVus), and -PreVus at least 1." }
    if ($MaxVus -gt $PreVus) {
        Write-Host "  note: -MaxVus $MaxVus > -PreVus ${PreVus}: the connect phase opens $PreVus connections; VUs created later open theirs on their first request (k6 also initializes them during the run)"
    }
    Assert-EmptyLot   # the lot must be 80/80 free; run never resets (run-load-test.ps1 reset does)

    @(
        'target=gcp', 'script=sustained-load.js', "name=$Name", "started=$((Get-Date).ToUniversalTime().ToString('o'))",
        "git=$(Get-GitRevision)", "k6=$(if ($InGcp) { 'on Cloud Build (version below, after the run)' } else { Get-NativeText k6 version })", "base_url=$url",
        "cloud_run=revision=$($svc.Revision) cpu=$($svc.Cpu) memory=$($svc.Memory) concurrency=$($svc.Concurrency) min=$($svc.Min) max=$($svc.Max) cpu_throttling=$($svc.CpuThrottle) pool=$($svc.Env['DB_POOL_SIZE']) permits=$($svc.Env['PARKING_CONCURRENCY_RESERVATIONPERMITS_PERMITS'])",
        "cloud_sql=$(Get-SqlSummary)", "redis=$(Get-RedisSummary)",
        "users=$($seeded.Count) batch=$($seeded.Tag) tokens_expire=$($seeded.ExpiresAt)",
        "var RATE=$Rate", "var DURATION=$Duration", "var PRE_VUS=$PreVus", "var MAX_VUS=$MaxVus", "var OPEN_SECONDS=$OpenSeconds", "var CONNECT_SECONDS=$ConnectSeconds"
    ) | Out-File -FilePath "$out.env.txt" -Encoding utf8

    Write-Host "== Test: $Name on $url"
    Write-Host ("   target {0:N0} requests/s for {1} after a {2} s connection initialization; Cloud Run {3} (min {4}, max {5}); k6 {6}" -f
        $Rate, $Duration, $ConnectSeconds, $svc.Revision, $svc.Min, $svc.Max, $(if ($InGcp) { 'on Cloud Build' } else { 'on this machine' }))
    if ($InGcp) {
        # The same k6 run on a Cloud Build worker (run-k6.sh); it appends the run window to env.txt.
        $code = Invoke-K6Build $out $url ($ConnectSeconds + $runSeconds + 900)
    } else {
        $vars = @{ BASE_URL = $url; USERS_FILE = (ConvertTo-K6Path $UsersFile); PRE_VUS = $PreVus; MAX_VUS = $MaxVus; OPEN_SECONDS = $OpenSeconds
            CONNECT_SECONDS = $ConnectSeconds; RATE = $Rate; DURATION = $Duration }
        $started = (Get-Date).ToUniversalTime()
        $code = Invoke-K6Observed 'sustained-load.js' $out $vars $runSeconds
        $ended = (Get-Date).ToUniversalTime()
        @("run_started=$($started.ToString('o'))", "run_ended=$($ended.ToString('o'))", "k6_exit_code=$code") |
            Out-File -FilePath "$out.env.txt" -Encoding utf8 -Append
    }
    if (-not (Test-Path "$out.json")) {
        throw "k6 wrote no summary (exit code $code): see gcp/results/$Name.k6.log$(if ($InGcp) { ' and the Cloud Build status above' })"
    }
    if ($code -ne 0 -and $code -ne 99 -and -not ("$(Get-Content -LiteralPath (Get-K6LogFile $out) -Raw -ErrorAction SilentlyContinue)" -match 'window-start=')) {
        throw "k6 stopped before the measured window (exit code $code): nothing was measured. See gcp/results/$Name.k6.log"
    }

    try {
        Invoke-Verify "$out.audit.txt" -Quiet
        $endedText = Get-EnvValue "$out.env.txt" 'run_ended'
        $ended = if ($endedText) { [DateTimeOffset]::Parse($endedText, [Globalization.CultureInfo]::InvariantCulture).UtcDateTime } else { (Get-Date).ToUniversalTime() }
        $wait = [int]($ended.AddSeconds($MonitoringDelaySeconds) - (Get-Date).ToUniversalTime()).TotalSeconds
        if ($wait -gt 0) {
            Write-Host "== Waiting $wait s for Cloud Monitoring to ingest the run (Ctrl+C is safe: run 'monitor $Name' and 'report $Name' later)"
            Start-Sleep -Seconds $wait
        }
        Invoke-Monitor -Quiet
        Invoke-Report
    } catch {
        # k6's results are saved: the steps after it (all read-only) can be finished later, e.g. after gcloud auth login.
        Write-Host "The load test itself finished (k6 exit code $code) and its files are saved; a later step failed:" -ForegroundColor Yellow
        Write-Host "  $($_.Exception.Message)" -ForegroundColor Yellow
        Write-Host '  Finish it with (read-only, nothing is reset):' -ForegroundColor Yellow
        foreach ($a in 'verify', 'monitor', 'report') { Write-Host "    .\infra\load-test\gcp\run-load-test.ps1 $a $Name" -ForegroundColor Yellow }
        throw
    }
    Write-Host "== Next benchmark: run-load-test.ps1 reset, then run-load-test.ps1 run <new NAME>. End of session: run-load-test.ps1 cleanup"
}

function Get-EnvValue([string]$File, [string]$Key) {
    $line = Get-Content -LiteralPath $File | Where-Object { $_ -like "$Key=*" } | Select-Object -Last 1
    if ($line) { return $line.Substring($Key.Length + 1) }
    return $null
}

function Get-RunWindow([string]$Out) {
    if (-not (Test-Path "$Out.env.txt")) { throw "gcp/results/$Name.env.txt not found." }
    $start = Get-EnvValue "$Out.env.txt" 'run_started'
    $end = Get-EnvValue "$Out.env.txt" 'run_ended'
    $logFile = Get-K6LogFile $Out
    $txt = if (Test-Path -LiteralPath $logFile) { Get-Content -LiteralPath $logFile -Raw } else { '' }
    if ($txt -match 'window-start=(\d+)') { $start = [DateTimeOffset]::FromUnixTimeMilliseconds([long]$Matches[1]).UtcDateTime.ToString('o') }
    if (-not $start -or -not $end) { throw "gcp/results/$Name has no run window (run_started / run_ended)." }
    $culture = [Globalization.CultureInfo]::InvariantCulture
    return @([DateTimeOffset]::Parse($start, $culture).UtcDateTime, [DateTimeOffset]::Parse($end, $culture).UtcDateTime)
}

function Get-TimeSeries([string]$Filter, [string]$Aligner, [string]$Reducer, [string[]]$GroupBy, [datetime]$From, [datetime]$To, [string]$Token) {
    $fmt = 'yyyy-MM-ddTHH:mm:ssZ'
    $q = @("filter=$([uri]::EscapeDataString($Filter))", "interval.startTime=$($From.ToString($fmt))", "interval.endTime=$($To.ToString($fmt))",
        'aggregation.alignmentPeriod=60s', "aggregation.perSeriesAligner=$Aligner")
    if ($Reducer) { $q += "aggregation.crossSeriesReducer=$Reducer" }
    foreach ($g in $GroupBy) { $q += "aggregation.groupByFields=$([uri]::EscapeDataString($g))" }
    $r = Invoke-RestMethod -Headers @{ Authorization = "Bearer $Token" } -Uri ("https://monitoring.googleapis.com/v3/projects/$ProjectId/timeSeries?" + ($q -join '&'))
    return @($r.timeSeries)
}

function Get-StagesOfRun([string]$Out) {
    # The run's stages (warm-up connect, warm-up, connect, open, steady, drain) from its env.txt and k6 output.
    $duration = ConvertTo-Seconds (Get-EnvValue "$Out.env.txt" 'var DURATION')
    $open = Get-EnvValue "$Out.env.txt" 'var OPEN_SECONDS'
    if (-not $open) { $open = 10 }
    $warmSeconds = 0
    if ("$(Get-EnvValue "$Out.env.txt" 'warmup')" -match '^(\S+) at ') { $warmSeconds = ConvertTo-Seconds $Matches[1] }
    $window = Get-RunWindow $Out
    $endedMs = ([DateTimeOffset]$window[1]).ToUnixTimeMilliseconds()
    return @(Get-RunStages $Out $duration ([int]$open) $warmSeconds $endedMs)
}

function Get-MonitoringPoints([datetime]$From, [datetime]$To, [string]$Token, [ref]$Errors) {
    # Every 1-minute point of the queried metrics. Cloud Run distributions (latency, concurrency, CPU, memory) are
    # merged across all series of a revision (response codes, instances) and then read at a percentile
    # (ALIGN_DELTA + REDUCE_PERCENTILE_nn): the revision's own p95, comparable with k6's. Instances and requests are
    # split by revision, so the replaced revision (reset) is not counted with the tested one.
    $run = "resource.type=`"cloud_run_revision`" AND resource.labels.service_name=`"$Service`""
    $sql = "resource.type=`"cloudsql_database`" AND resource.labels.database_id=`"${ProjectId}:$SqlInstance`""
    $redis = "resource.type=`"redis_instance`" AND resource.labels.instance_id=`"projects/$ProjectId/locations/$Region/instances/$RedisInstance`""
    $rev = 'resource.labels.revision_name'
    # key, resource filter, metric, aligner, cross-series reducer, group by, scale
    $queries = @(
        @('run_rps', $run, 'run.googleapis.com/request_count', 'ALIGN_RATE', 'REDUCE_SUM', @($rev, 'metric.labels.response_code_class'), 1),
        @('run_p50', $run, 'run.googleapis.com/request_latencies', 'ALIGN_DELTA', 'REDUCE_PERCENTILE_50', @($rev), 1),
        @('run_p95', $run, 'run.googleapis.com/request_latencies', 'ALIGN_DELTA', 'REDUCE_PERCENTILE_95', @($rev), 1),
        @('run_p99', $run, 'run.googleapis.com/request_latencies', 'ALIGN_DELTA', 'REDUCE_PERCENTILE_99', @($rev), 1),
        @('run_instances', $run, 'run.googleapis.com/container/instance_count', 'ALIGN_MAX', 'REDUCE_SUM', @($rev, 'metric.labels.state'), 1),
        @('run_conc_p50', $run, 'run.googleapis.com/container/max_request_concurrencies', 'ALIGN_DELTA', 'REDUCE_PERCENTILE_50', @($rev), 1),
        @('run_conc_p99', $run, 'run.googleapis.com/container/max_request_concurrencies', 'ALIGN_DELTA', 'REDUCE_PERCENTILE_99', @($rev), 1),
        @('run_cpu_p50', $run, 'run.googleapis.com/container/cpu/utilizations', 'ALIGN_DELTA', 'REDUCE_PERCENTILE_50', @($rev), 100),
        @('run_cpu_p99', $run, 'run.googleapis.com/container/cpu/utilizations', 'ALIGN_DELTA', 'REDUCE_PERCENTILE_99', @($rev), 100),
        @('run_mem_p99', $run, 'run.googleapis.com/container/memory/utilizations', 'ALIGN_DELTA', 'REDUCE_PERCENTILE_99', @($rev), 100),
        @('sql_cpu', $sql, 'cloudsql.googleapis.com/database/cpu/utilization', 'ALIGN_MAX', '', @(), 100),
        @('sql_connections', $sql, 'cloudsql.googleapis.com/database/postgresql/num_backends', 'ALIGN_MAX', 'REDUCE_SUM', @(), 1),
        @('sql_tps', $sql, 'cloudsql.googleapis.com/database/postgresql/transaction_count', 'ALIGN_RATE', 'REDUCE_SUM', @(), 1),
        @('sql_write_ops', $sql, 'cloudsql.googleapis.com/database/disk/write_ops_count', 'ALIGN_RATE', '', @(), 1),
        @('redis_cmds', $redis, 'redis.googleapis.com/commands/calls', 'ALIGN_RATE', 'REDUCE_SUM', @(), 1),
        @('redis_clients', $redis, 'redis.googleapis.com/clients/connected', 'ALIGN_MAX', 'REDUCE_SUM', @(), 1),
        @('redis_cpu', $redis, 'redis.googleapis.com/stats/cpu_utilization', 'ALIGN_RATE', 'REDUCE_SUM', @(), 1),
        @('redis_mem', $redis, 'redis.googleapis.com/stats/memory/usage_ratio', 'ALIGN_MAX', 'REDUCE_MAX', @(), 100),
        @('redis_rejected', $redis, 'redis.googleapis.com/stats/reject_connections_count', 'ALIGN_DELTA', 'REDUCE_SUM', @(), 1))
    $points = New-Object System.Collections.Generic.List[object]
    foreach ($q in $queries) {
        try {
            foreach ($s in (Get-TimeSeries "$($q[1]) AND metric.type=`"$($q[2])`"" $q[3] $q[4] $q[5] $From $To $Token)) {
                $labels = ''
                if ($s.metric.labels) { $labels = (@($s.metric.labels.PSObject.Properties | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join ';') }
                foreach ($p in @($s.points)) {
                    $v = $null
                    if ($null -ne $p.value.doubleValue) { $v = [double]$p.value.doubleValue }
                    elseif ($null -ne $p.value.int64Value) { $v = [double]$p.value.int64Value }
                    if ($null -eq $v) { continue }
                    $endMs = ([DateTimeOffset](ConvertTo-UtcTime $p.interval.endTime)).ToUnixTimeMilliseconds()
                    $points.Add([pscustomobject]@{ Metric = $q[0]; Revision = "$($s.resource.labels.revision_name)"; Labels = $labels; EndMs = $endMs; Value = $v * $q[6] })
                }
            }
        } catch {
            $Errors.Value += "$($q[0]): $($_.Exception.Message)"
        }
    }
    return $points
}

function Get-MonitoringRows($Points, $Stages, [string]$Tested) {
    # One row per minute: the tested revision's Cloud Run figures, the other revisions' instances, Cloud SQL and Redis,
    # and how many seconds of the measured window (and of an older flow's warm-up) the minute covers.
    $num = { param($metric, $endMs, $revision, $labelLike)
        $sel = @($Points | Where-Object { $_.Metric -eq $metric -and $_.EndMs -eq $endMs -and ($null -eq $revision -or $_.Revision -eq $revision) -and (-not $labelLike -or $_.Labels -like $labelLike) })
        if ($sel.Count -eq 0) { return $null }
        return ($sel | Measure-Object -Property Value -Sum).Sum }
    $winFrom = ($Stages | Where-Object { $_.Name -eq 'open' } | Select-Object -First 1).FromMs
    $winTo = ($Stages | Where-Object { $_.Name -in 'open', 'steady' } | Measure-Object ToMs -Maximum).Maximum
    $warm = @($Stages | Where-Object { $_.Name -like 'warm-up*' })
    $rows = @()
    foreach ($endMs in @($Points | Select-Object -ExpandProperty EndMs -Unique | Sort-Object)) {
        $startMs = $endMs - 60000
        $r = [pscustomobject]@{
            EndMs = $endMs
            Rps = & $num 'run_rps' $endMs $Tested $null
            P50 = & $num 'run_p50' $endMs $Tested $null; P95 = & $num 'run_p95' $endMs $Tested $null; P99 = & $num 'run_p99' $endMs $Tested $null
            Active = & $num 'run_instances' $endMs $Tested '*state=active*'; Idle = & $num 'run_instances' $endMs $Tested '*state=idle*'
            Other = ($Points | Where-Object { $_.Metric -eq 'run_instances' -and $_.EndMs -eq $endMs -and $_.Revision -ne $Tested } | Measure-Object Value -Sum).Sum
            Conc50 = & $num 'run_conc_p50' $endMs $Tested $null; Conc99 = & $num 'run_conc_p99' $endMs $Tested $null
            Cpu50 = & $num 'run_cpu_p50' $endMs $Tested $null; Cpu99 = & $num 'run_cpu_p99' $endMs $Tested $null
            Mem99 = & $num 'run_mem_p99' $endMs $Tested $null
            SqlCpu = & $num 'sql_cpu' $endMs $null $null; SqlConn = & $num 'sql_connections' $endMs $null $null; SqlTps = & $num 'sql_tps' $endMs $null $null
            Redis = & $num 'redis_cmds' $endMs $null $null
            RedisCpu = & $num 'redis_cpu' $endMs $null $null; RedisMem = & $num 'redis_mem' $endMs $null $null
            RedisRejected = & $num 'redis_rejected' $endMs $null $null
            WindowSecs = [Math]::Max(0, [Math]::Min($endMs, $winTo) - [Math]::Max($startMs, $winFrom)) / 1000
            WarmSecs = ($warm | ForEach-Object { [Math]::Max(0, [Math]::Min($endMs, $_.ToMs) - [Math]::Max($startMs, $_.FromMs)) } | Measure-Object -Sum).Sum / 1000
            Mix = Get-StageMix $startMs $endMs $Stages
            Minute = '{0:HH:mm}-{1:HH:mm}' -f [DateTimeOffset]::FromUnixTimeMilliseconds($startMs).UtcDateTime, [DateTimeOffset]::FromUnixTimeMilliseconds($endMs).UtcDateTime
        }
        $r | Add-Member -NotePropertyName Instances -NotePropertyValue $(if ($null -eq $r.Active -and $null -eq $r.Idle) { $null } else { [double]$r.Active + [double]$r.Idle })
        $rows += $r
    }
    return $rows
}

function Get-TestedRevision($Points, [string]$Tested) {
    # The revision under test (env.txt), or else the one that served the most requests.
    if ($Tested) { return $Tested }
    return ($Points | Where-Object { $_.Metric -eq 'run_rps' } | Group-Object Revision | Sort-Object { ($_.Group | Measure-Object Value -Sum).Sum } -Descending | Select-Object -First 1).Name
}

function Format-MonitoringSummary($Points, $Stages, [string]$Tested, [datetime]$From, [datetime]$To, [string[]]$Errors, [string]$CloudRun = '') {
    # The autoscaling summary first, then a per-minute table of the tested revision (and the other revisions' instances),
    # labelled with the run stages each minute covers, then the window-only summary. $CloudRun: env.txt's cloud_run line.
    $fmt = { param($v, $f = 'N0') if ($null -eq $v) { '-' } else { $v.ToString($f) } }
    $Tested = Get-TestedRevision $Points $Tested
    $winFrom = ($Stages | Where-Object { $_.Name -eq 'open' } | Select-Object -First 1).FromMs
    $warm = @($Stages | Where-Object { $_.Name -like 'warm-up*' })
    $rows = @(Get-MonitoringRows $Points $Stages $Tested)

    # --- Autoscaling: observed (Cloud Monitoring) first, inferred reasons apart ---
    $min = '?'; $max = '?'; $limit = $null
    if ($CloudRun -match '\bmin=(\S+)') { $min = $Matches[1] }
    if ($CloudRun -match '\bmax=(\S+)') { $max = $Matches[1] }
    if ($CloudRun -match '\bconcurrency=(\d+)') { $limit = [double]$Matches[1] }
    $firstStage = ($Stages | Measure-Object FromMs -Minimum).Minimum
    $lastStage = ($Stages | Measure-Object ToMs -Maximum).Maximum
    $known = @($rows | Where-Object { $null -ne $_.Instances })
    $before = $known | Where-Object { $_.EndMs -le $firstStage } | Select-Object -Last 1
    $during = @($known | Where-Object { $_.WindowSecs -gt 0 })
    $after = $known | Where-Object { $_.EndMs - 60000 -ge $lastStage } | Select-Object -Last 1
    $peak = $known | Sort-Object -Property @{ Expression = 'Instances'; Descending = $true }, @{ Expression = 'EndMs'; Descending = $false } | Select-Object -First 1
    $lines = @("autoscaling (tested revision $Tested; Cloud Monitoring 1-minute points; instances = active + idle, the most seen in the minute):",
        "  configured: min $min, max $max instances$(if ($limit) { "; at most $limit concurrent requests per instance" })")
    if ($known.Count -eq 0) {
        $lines += '  observed: no instance data'
    } else {
        $span = if ($during.Count) { $d = $during | Measure-Object Instances -Minimum -Maximum; if ($d.Minimum -eq $d.Maximum) { "$($d.Minimum)" } else { "$($d.Minimum)-$($d.Maximum)" } } else { '-' }
        $lines += ('  observed: before the run {0}; during the window {1}; after the run {2}' -f
            $(if ($before) { "$($before.Instances) ($($before.Minute))" } else { '-' }), $span, $(if ($after) { "$($after.Instances) ($($after.Minute))" } else { '-' }))
        $lines += ('  peak: {0} instances ({1} active / {2} idle) in {3} [{4}]' -f $peak.Instances, (& $fmt $peak.Active), (& $fmt $peak.Idle), $peak.Minute, $peak.Mix)
        $changes = @()
        for ($i = 1; $i -lt $known.Count; $i++) {
            $delta = $known[$i].Instances - $known[$i - 1].Instances
            if ($delta -ne 0) { $changes += [pscustomobject]@{ Row = $known[$i]; From = $known[$i - 1].Instances; Delta = $delta } }
        }
        $lines += '  observed scale events (instance count changed from the previous minute):'
        if ($changes.Count -eq 0) { $lines += '    none' }
        foreach ($c in $changes) {
            $lines += ('    {0}  {1} -> {2} ({3}{4})  [{5}]' -f $c.Row.Minute, $c.From, $c.Row.Instances, $(if ($c.Delta -gt 0) { 'up +' } else { 'down ' }), $c.Delta, $c.Row.Mix)
        }
        $ups = @($changes | Where-Object { $_.Delta -gt 0 })
        if ($ups.Count -gt 0) {
            $lines += '  inferred, not proven: Cloud Run decides on its own signals, which these metrics do not show. Concurrency p99 and CPU p99 are'
            $lines += '  diagnostic indicators of each scale-up minute, not the trigger (Cloud Run aims at about 60% of the concurrency limit and of CPU):'
            foreach ($c in $ups) {
                $hint = if ($limit -and $c.Row.Conc99 -ge 0.6 * $limit) { 'many requests in progress per instance' }
                    elseif ($c.Row.Cpu99 -ge 60) { 'high CPU' } else { 'no high indicator in the 1-minute data' }
                $lines += ('    {0}: concurrency p99 {1}{2}, CPU p99 {3}%, {4} req/s -> {5}' -f $c.Row.Minute, (& $fmt $c.Row.Conc99),
                    $(if ($limit -and $null -ne $c.Row.Conc99) { ' ({0:N0}% of {1})' -f (100 * $c.Row.Conc99 / $limit), $limit } else { '' }), (& $fmt $c.Row.Cpu99), (& $fmt $c.Row.Rps), $hint)
            }
        }
    }

    $lines += @("resources (Cloud Monitoring, per minute, $($From.ToString('HH:mm'))-$($To.ToString('HH:mm')) UTC; tested revision $Tested):",
        '  Cloud Run columns are the tested revision: requests/s; latency p50/p95/p99 (ms) and CPU and concurrency percentiles of its',
        '  merged distribution (all response codes, all instances); instances active/idle; "other rev." = instances of other revisions.',
        ('  {0,-11} {1,7} {2,6} {3,6} {4,6} {5,8} {6,6} {7,9} {8,9} {9,5} {10,6} {11,6} {12,7} {13,8}  {14}' -f 'minute UTC', 'req/s', 'p50', 'p95', 'p99', 'inst a/i', 'other', 'conc 50/99', 'cpu% 50/99', 'mem%', 'sqlcpu', 'sqlcon', 'sql tx/s', 'redis/s', 'stages'))
    foreach ($r in $rows) {
        $lines += ('  {0,-11} {1,7} {2,6} {3,6} {4,6} {5,8} {6,6} {7,9} {8,9} {9,5} {10,6} {11,6} {12,7} {13,8}  {14}' -f $r.Minute, (& $fmt $r.Rps 'N1'),
            (& $fmt $r.P50), (& $fmt $r.P95), (& $fmt $r.P99), ('{0}/{1}' -f (& $fmt $r.Active), (& $fmt $r.Idle)), (& $fmt $r.Other),
            ('{0}/{1}' -f (& $fmt $r.Conc50), (& $fmt $r.Conc99)), ('{0}/{1}' -f (& $fmt $r.Cpu50), (& $fmt $r.Cpu99)), (& $fmt $r.Mem99),
            (& $fmt $r.SqlCpu), (& $fmt $r.SqlConn), (& $fmt $r.SqlTps 'N1'), (& $fmt $r.Redis), $r.Mix)
    }
    $summarize = {
        param($label, $sel)
        if ($sel.Count -eq 0) { return "  ${label}: no minute" }
        $stat = { param($p) $v = @($sel | ForEach-Object { $_.$p } | Where-Object { $null -ne $_ }); if ($v.Count -eq 0) { '-' } else { $m = $v | Measure-Object -Average -Maximum; '{0:N0}/{1:N0}' -f $m.Average, $m.Maximum } }
        return ('  {0} ({1} min): req/s {2}, p95 {3} ms, p99 {4} ms, active instances {5}, concurrency p99 {6}, CPU p99 {7}% (avg/peak)' -f $label, $sel.Count,
            (& $stat 'Rps'), (& $stat 'P95'), (& $stat 'P99'), (& $stat 'Active'), (& $stat 'Conc99'), (& $stat 'Cpu99'))
    }
    $full = @($rows | Where-Object { $_.WindowSecs -ge 60 })
    $windowLabel = 'window minutes (60 s inside the measured window)'
    if ($full.Count -eq 0) { $full = @($rows | Where-Object { $_.WindowSecs -ge 30 }); $windowLabel = 'window minutes (at least 30 s inside the measured window)' }
    $lines += & $summarize $windowLabel $full
    if ($warm.Count -gt 0) {   # results of the older two-run flow
        $lines += & $summarize 'warm-up minutes (older flow; at least 30 s of warm-up, no window)' @($rows | Where-Object { $_.WarmSecs -ge 30 -and $_.WindowSecs -eq 0 })
    }
    $atOpen = $rows | Where-Object { $_.EndMs -gt $winFrom } | Select-Object -First 1
    $beforeOpen = $rows | Where-Object { $_.EndMs -le $winFrom } | Select-Object -Last 1
    if ($beforeOpen -or $atOpen) {
        $lines += ('  instances of the tested revision: {0} active / {1} idle in the minute before the window opened, {2} active in the minute it opened' -f
            (& $fmt $beforeOpen.Active), (& $fmt $beforeOpen.Idle), (& $fmt $atOpen.Active))
    }
    $rejected = ($Points | Where-Object { $_.Metric -eq 'redis_rejected' } | Measure-Object Value -Sum).Sum
    $lines += "  Redis rejected connections: $(& $fmt $rejected)"
    foreach ($e in $Errors) { $lines += "  query error: $e" }
    $lines += "  console: https://console.cloud.google.com/run/detail/$Region/$Service/metrics?project=$ProjectId"
    $lines += "           https://console.cloud.google.com/sql/instances/$SqlInstance/system-insights?project=$ProjectId"
    $lines += "           https://console.cloud.google.com/memorystore/redis/locations/$Region/instances/$RedisInstance/details/monitoring?project=$ProjectId"
    return $lines
}

function Import-MonitoringPoints([string]$CsvFile) {
    # The points Invoke-Monitor saved (NAME.monitoring.csv), in the shape Get-MonitoringPoints returns.
    if (-not (Test-Path -LiteralPath $CsvFile)) { return @() }
    $culture = [Globalization.CultureInfo]::InvariantCulture
    foreach ($r in (Import-Csv -LiteralPath $CsvFile)) {
        [pscustomobject]@{ Metric = $r.metric; Revision = $r.revision; Labels = $r.labels; Value = [double]::Parse($r.value, $culture)
            EndMs = [DateTimeOffset]::Parse($r.minute_end_utc, $culture).ToUnixTimeMilliseconds() }
    }
}

function Invoke-Monitor([switch]$Quiet) {
    # Read-only: Cloud Monitoring points from 2 minutes before to 2 minutes after the run, per minute and per revision,
    # labelled with the run's stages. Writes NAME.monitoring.csv (every point) and NAME.monitoring.txt (the autoscaling
    # summary first, then the per-minute table); -Quiet (run) leaves the console to the report. A summary in the older
    # format is kept once as NAME.monitoring-v1.txt.
    if (-not $Name) { throw 'monitor needs the NAME of a run.' }
    $out = Join-Path $ResultsDir $Name
    $stages = @(Get-StagesOfRun $out)
    if (-not ($stages | Where-Object { $_.Name -eq 'open' })) { throw "gcp/results/$Name.txt has no window-start: not a sustained-load run." }
    $tested = ''
    if ("$(Get-EnvValue "$out.env.txt" 'cloud_run')" -match 'revision=(\S+)') { $tested = $Matches[1] }
    $fromMs = ($stages | Measure-Object FromMs -Minimum).Minimum - 120000
    $toMs = ($stages | Measure-Object ToMs -Maximum).Maximum + 120000
    $from = [DateTimeOffset]::FromUnixTimeMilliseconds([long]([Math]::Floor($fromMs / 60000) * 60000)).UtcDateTime
    $to = [DateTimeOffset]::FromUnixTimeMilliseconds([long]([Math]::Ceiling($toMs / 60000) * 60000)).UtcDateTime
    $token = Get-NativeText gcloud auth print-access-token
    $errors = @()
    $points = Get-MonitoringPoints $from $to $token ([ref]$errors)
    $points | ForEach-Object {
        [pscustomobject]@{
            metric = $_.Metric; revision = $_.Revision; labels = $_.Labels
            minute_end_utc = [DateTimeOffset]::FromUnixTimeMilliseconds($_.EndMs).UtcDateTime.ToString('yyyy-MM-ddTHH:mm:ssZ')
            value = $_.Value; stages = Get-StageMix ($_.EndMs - 60000) $_.EndMs $stages
        }
    } | Export-Csv -LiteralPath "$out.monitoring.csv" -NoTypeInformation -Encoding UTF8
    $lines = Format-MonitoringSummary $points $stages $tested $from $to $errors "$(Get-EnvValue "$out.env.txt" 'cloud_run')"
    if ((Test-Path "$out.monitoring.txt") -and -not (Test-Path "$out.monitoring-v1.txt") -and
        -not ((Get-Content -LiteralPath "$out.monitoring.txt" -TotalCount 1) -match 'per minute|autoscaling')) {
        Copy-Item -LiteralPath "$out.monitoring.txt" -Destination "$out.monitoring-v1.txt"
    }
    if (-not $Quiet) { $lines | ForEach-Object { Write-Host $_ } }
    $lines | Out-File -FilePath "$out.monitoring.txt" -Encoding utf8
}

function Invoke-Report {
    # Two files from the run's results: NAME.report.txt, the system performance assessment (printed), and
    # NAME.diagnostics.txt, the technical details (k6 iterations, drops, outcome classes, time series per stage, load
    # generator, k6 thresholds, the original k6 verdict and exit code).
    if (-not $Name) { throw 'report needs the NAME of a run.' }
    $out = Join-Path $ResultsDir $Name
    if (-not (Test-Path "$out.json")) { throw "gcp/results/$Name.json not found." }
    $j = Get-Content -LiteralPath "$out.json" -Raw | ConvertFrom-Json
    $m = $j.metrics
    function Get-Metric([string]$Metric, [string]$Field = 'count') {
        $v = $m.$Metric
        if ($null -eq $v -or $null -eq $v.$Field) { return 0 }
        return [double]$v.$Field
    }
    function Format-Count([string]$Metric) {
        # 'n/a' for a sub-metric that older runs did not record.
        $v = $m.$Metric
        if ($null -eq $v -or $null -eq $v.count) { return 'n/a' }
        return '{0:N0}' -f [double]$v.count
    }
    $rate = [int](Get-EnvValue "$out.env.txt" 'var RATE')
    $duration = ConvertTo-Seconds (Get-EnvValue "$out.env.txt" 'var DURATION')
    $started = Get-Metric 'started_iterations'; $dropped = Get-Metric 'dropped_iterations'
    # Each completed iteration is one classified request; k6's own iterations metric also counts the connect phase.
    $measure = Get-Metric 'completed_requests{window:measure}'; $drain = Get-Metric 'completed_requests{window:drain}'
    $cloudBuild = Get-EnvValue "$out.env.txt" 'cloud_build'
    $k6Code = "$(Get-EnvValue "$out.env.txt" 'k6_exit_code')"
    $stages = @()
    try { $stages = @(Get-StagesOfRun $out) } catch { }
    $winFrom = ($stages | Where-Object { $_.Name -eq 'open' } | Select-Object -First 1).FromMs
    $winTo = ($stages | Where-Object { $_.Name -in 'open', 'steady' } | Measure-Object ToMs -Maximum).Maximum
    $samples = @(Read-K6ApiSamples "$out.k6api.ndjson")
    $lines = @(
        "== $Name (GCP Cloud Run): sustained-load.js, RATE=$rate/s, DURATION=${duration}s",
        "target: $(Get-EnvValue "$out.env.txt" 'base_url')",
        "cloud run: $(Get-EnvValue "$out.env.txt" 'cloud_run')",
        "cloud sql: $(Get-EnvValue "$out.env.txt" 'cloud_sql')",
        "redis: $(Get-EnvValue "$out.env.txt" 'redis')",
        "users: $(Get-EnvValue "$out.env.txt" 'users'); git $(Get-EnvValue "$out.env.txt" 'git'); $(Get-EnvValue "$out.env.txt" 'k6')",
        "cloud build: $(if ($cloudBuild) { "$cloudBuild (status: did the load generator run; the benchmark verdict is k6's, below)" } else { 'not used (k6 on this machine)' })")

    # --- Connection initialization (not measured) ---
    $connectReqs = Get-Metric 'http_reqs{name:connect}'
    $connectDrops = $null   # k6's dropped_iterations when the window opened (5-s samples aligned to window-start)
    if ($winFrom -and $samples.Count -gt 0) {
        $atOpen = $samples | Where-Object { [Math]::Abs($_.T - $winFrom) -le 1000 } | Sort-Object { [Math]::Abs($_.T - $winFrom) } | Select-Object -First 1
        if ($atOpen) { $connectDrops = Get-K6Value $atOpen 'dropped_iterations' }
    }
    if ($connectReqs -gt 0) {
        $lines += ('connection initialization (not measured): {0:N0} requests (GET /api/wallet), {1:N0} failed, p95 {2:N0} ms; dropped {3}' -f $connectReqs,
            (Get-Metric 'http_req_failed{name:connect}' 'passes'), (Get-Metric 'http_req_duration{name:connect}' 'p(95)'),
            $(if ($null -eq $connectDrops) { 'n/a (no time series)' } else { '{0:N0}' -f $connectDrops }))
    }
    if (Test-Path "$out-warmup.json") {   # results of the older flow: warm-up as a separate k6 run
        $w = (Get-Content -LiteralPath "$out-warmup.json" -Raw | ConvertFrom-Json).metrics
        $wFailed = if ($w.http_req_failed) { $w.http_req_failed.passes } else { 0 }
        $wConnect = if ($w.'http_reqs{name:connect}') { $w.'http_reqs{name:connect}'.count } else { 0 }
        $wDropped = if ($w.dropped_iterations) { $w.dropped_iterations.count } else { 0 }
        $lines += ('warm-up (older flow: separate k6 run, not measured): {0:N0} requests ({1:N0} in its connect phase), {2:N0} failed, {3:N0} dropped, peak active VUs {4:N0}, p95 {5:N0} ms' -f
            $w.http_reqs.count, $wConnect, $wFailed, $wDropped, $w.vus.max, $w.http_req_duration.'p(95)')
    }

    # --- Measured window ---
    # target = RATE x DURATION; started = sent in the window; dropped = no free VU when due; the rest is k6's own
    # scheduling discrepancy (ramping-arrival-rate starts a few fewer iterations right after the rate jump).
    $target = $rate * $duration
    $windowDrops = if ($null -ne $connectDrops) { $dropped - $connectDrops } else { $dropped }
    $lines += "measured window: $rate/s for $duration s"
    $lines += ('  iterations: target {0:N0}; started {1:N0}; dropped {2:N0}{3}; scheduling discrepancy {4:N0} (neither started nor dropped by k6)' -f $target, $started,
        $windowDrops, $(if ($null -ne $connectDrops) { " (k6 counted {0:N0} in all, {1:N0} of them in the connect phase)" -f $dropped, $connectDrops } else { '' }),
        ($target - $started - $windowDrops))
    $lines += ("  throughput: {0:N1} requests/s completed within the {1} s window ({2} requests); {3:N1} iterations/s started" -f ($measure / $duration), $duration, $measure, ($started / $duration))
    $lines += ("  drain: {0} window requests completed after the window (counted for the window); k6 http_reqs over the whole run: {1:N1}/s" -f $drain, (Get-Metric 'http_reqs' 'rate'))
    # Requests by outcome: sent = answered + no response.
    $unexpectedHttp = Get-Metric 'failure{kind:unexpected_http}'; $noResponse = Get-Metric 'failure{kind:no_response}'
    $kindKnown = $null -ne $m.'failure{kind:no_response}'
    $lines += ('  requests: sent {0:N0}; answered {1:N0} = success {2:N0} (2xx) + expected business rejections {3:N0} (409) + capacity {4:N0} (503/429) + unexpected HTTP {5}; no response {6} (timeout or network error)' -f
        $started, ((Get-Metric 'success') + (Get-Metric 'business') + (Get-Metric 'capacity') + $unexpectedHttp), (Get-Metric 'success'), (Get-Metric 'business'), (Get-Metric 'capacity'),
        $(if ($kindKnown) { '{0:N0}' -f $unexpectedHttp } else { 'n/a' }), $(if ($kindKnown) { '{0:N0}' -f $noResponse } else { "n/a (failures in all: $(Get-Metric 'failure'))" }))
    $lines += ('  {0,-10} {1,9} {2,9} {3,9} {4,9} {5,9} {6,9}' -f 'endpoint', 'sent', 'success', 'business', 'capacity', 'failure', 'no resp')
    foreach ($e in 'reserve', 'spaces', 'deposit') {
        $lines += ('  {0,-10} {1,9} {2,9} {3,9} {4,9} {5,9} {6,9}' -f $e, (Format-Count "started_iterations{name:$e}"), (Format-Count "success{name:$e}"),
            (Format-Count "business{name:$e}"), (Format-Count "capacity{name:$e}"), (Format-Count "failure{name:$e}"), (Format-Count "failure{name:$e,kind:no_response}"))
    }
    $logFile = Get-K6LogFile $out
    $txtLines = if (Test-Path -LiteralPath $logFile) { @(Get-Content -LiteralPath $logFile) } else { @() }
    $lines += ('  VUs: pre-allocated {0}, max {1}; peak active {2:N0}; "Insufficient VUs" warnings {3}' -f (Get-EnvValue "$out.env.txt" 'var PRE_VUS'),
        (Get-EnvValue "$out.env.txt" 'var MAX_VUS'), (Get-Metric 'vus' 'max'), @($txtLines | Where-Object { $_ -match 'Insufficient VUs' }).Count)
    $lines += 'latency (ms)                          p95      p99      max      med'
    foreach ($endpoint in 'reserve', 'spaces', 'deposit') {
        foreach ($tag in "name:$endpoint", "name:$endpoint,phase:open", "name:$endpoint,phase:steady") {
            $key = "http_req_duration{$tag}"
            if ((Get-Metric $key 'max') -ne 0) {
                $lines += ('  {0,-32} {1,8:N0} {2,8:N0} {3,8:N0} {4,8:N0}' -f $tag, (Get-Metric $key 'p(95)'), (Get-Metric $key 'p(99)'), (Get-Metric $key 'max'), (Get-Metric $key 'med'))
            } else {
                $lines += ('  {0,-32} no requests' -f $tag)
            }
        }
    }
    $lines += ("business rejections: {0} (SPACE_ALREADY_RESERVED={1}, VEHICLE_ALREADY_RESERVED={2}, INSUFFICIENT_BALANCE={3})" -f (Get-Metric 'business'),
        (Get-Metric 'business{code:SPACE_ALREADY_RESERVED}'), (Get-Metric 'business{code:VEHICLE_ALREADY_RESERVED}'), (Get-Metric 'business{code:INSUFFICIENT_BALANCE}'))
    $failKey = if ($null -ne $m.'http_req_failed{stage:window}') { 'http_req_failed{stage:window}' } else { 'http_req_failed{scenario:load}' }
    $lines += ("technical failures: capacity={0} (503={1} 429={2}), unexpected={3}; {4}={5}" -f (Get-Metric 'capacity'),
        (Get-Metric 'capacity{status:503}'), (Get-Metric 'capacity{status:429}'), (Get-Metric 'failure'), $failKey, (Get-Metric $failKey 'value'))
    # Time series (5-s samples of k6's REST API) and the load generator, per stage. The warm-up part exists only in
    # results of the older two-run flow.
    $runSeries = @()
    foreach ($part in @(@("$out-warmup", @('spaces', 'wallet', 'me'), 'warm-up'), @($out, @('reserve', 'spaces', 'deposit'), 'run'))) {
        $partSamples = @(Read-K6ApiSamples "$($part[0]).k6api.ndjson")
        if ($partSamples.Count -lt 2) {
            if ($part[2] -eq 'run') { $lines += 'time series: not recorded (runs before the k6 REST API sampling)' }
            continue
        }
        $series = @(ConvertTo-K6TimeSeries $partSamples $stages $winFrom $part[1])
        $series | Export-Csv -LiteralPath "$($part[0]).timeseries.csv" -NoTypeInformation -Encoding UTF8
        if ($part[2] -eq 'run') { $runSeries = $series }
        $own = @($stages | Where-Object { if ($part[2] -eq 'warm-up') { $_.Name -like 'warm-up*' } else { $_.Name -notlike 'warm-up*' } })
        $lines += @(Get-StageSummary $series $own) -replace '^time series per stage', "time series of the $($part[2]) per stage"
        if ($part[2] -eq 'run') {
            # Is the arrival rate constant over the window? Requests sent per second in each full 5-s interval.
            $win = @($series | Where-Object { $_.stage -in 'open', 'steady' })
            if ($win.Count -gt 0) {
                $r = $win | Measure-Object -Property sent_rps -Minimum -Maximum -Average
                $low = $win | Sort-Object sent_rps | Select-Object -First 1
                $lines += ('  window arrival rate (sent/s per 5-s interval, target {0}): min {1:N1} (interval ending {2} s after the window opened), max {3:N1}, mean {4:N1}' -f
                    $rate, $r.Minimum, $low.t_s, $r.Maximum, $r.Average)
            }
        }
    }
    $gen = @(Read-GeneratorSamples "$out.generator.csv")
    if ($gen.Count -gt 0 -and $winFrom) { $lines += Get-GeneratorSummary $gen $winFrom $winTo 'window' }
    $warmStage = $stages | Where-Object { $_.Name -eq 'warm-up' } | Select-Object -First 1
    $warmGen = @(Read-GeneratorSamples "$out-warmup.generator.csv")
    if ($warmGen.Count -gt 0 -and $warmStage) { $lines += Get-GeneratorSummary $warmGen $warmStage.FromMs $warmStage.ToMs 'warm-up' }
    if (Test-Path "$out.dashboard.html") { $lines += "k6 dashboard (latency percentiles over time): gcp/results/$Name.dashboard.html" }
    $lines += 'thresholds crossed:'
    $crossed = @()
    foreach ($p in $m.PSObject.Properties) {
        if ($p.Value.thresholds) {
            foreach ($t in $p.Value.thresholds.PSObject.Properties) { if ($t.Value -eq $true) { $crossed += "  $($p.Name)  $($t.Name)" } }
        }
    }
    if ($crossed.Count -eq 0) { $lines += '  none' } else { $lines += $crossed }
    if ($connectDrops -gt 0) {
        $lines += ("  NOTE: k6's dropped_iterations threshold counts the whole scenario: it included {0:N0} drops of the connect phase. Window drops: {1:N0} (limit {2:N0})" -f
            $connectDrops, $windowDrops, [Math]::Floor($target * 0.001))
    }
    $lines += Format-Verdict $k6Code
    $lines += @($txtLines | Where-Object { $_ -match 'seed batch .* spaces free|after the run: |^k6 exit code|^load generator' } | ForEach-Object { ($_ -replace '^.*?(seed batch|after the run:)', '$1') -replace '"? source=console.*$', '' })
    $lines += "infrastructure and autoscaling details: gcp/results/$Name.monitoring.txt; database audit: gcp/results/$Name.audit.txt; k6 log: gcp/results/$(Split-Path $logFile -Leaf)"
    $lines | Out-File -FilePath "$out.diagnostics.txt" -Encoding utf8

    $unanswered = $null   # requests that completed inside the window without an answer: no_response at window end - at its start
    if ($winFrom -and $samples.Count -gt 0) {
        $near = { param($ms) $samples | Where-Object { [Math]::Abs($_.T - $ms) -le 1000 } | Sort-Object { [Math]::Abs($_.T - $ms) } | Select-Object -First 1 }
        $a = & $near $winFrom; $b = & $near $winTo
        if ($a -and $b) { $unanswered = (Get-K6Value $b 'failure{kind:no_response}') - (Get-K6Value $a 'failure{kind:no_response}') }
    }
    $report = Format-PerformanceReport $out $m $stages $runSeries $unanswered $txtLines
    $report | Out-File -FilePath "$out.report.txt" -Encoding utf8
    $report | ForEach-Object { Write-Host $_ }
    Write-Host ''
    Write-Host "Results: $ResultsDir"
    foreach ($f in @("$Name.report.txt", "$Name.diagnostics.txt", "$Name.monitoring.txt", (Split-Path $logFile -Leaf), "$Name.timeseries.csv", "$Name.dashboard.html")) {
        if (Test-Path -LiteralPath (Join-Path $ResultsDir $f)) { Write-Host "  $f" }
    }
}

function Format-PerformanceReport([string]$Out, $M, $Stages, $RunSeries, $Unanswered, [string[]]$LogLines) {
    # The system performance assessment, not k6's benchmark verdict: PASS/FAIL for what the requirements define
    # (correctness from the database audit, autoscaling from Cloud Monitoring), measured numbers for throughput and
    # latency (the requirements set no target for them; sections B and C still show the test's own references).
    $val = { param($k, $f = 'count') $v = $M.$k; if ($null -eq $v -or $null -eq $v.$f) { $null } else { [double]$v.$f } }
    $envv = { param($k) "$(Get-EnvValue "$Out.env.txt" $k)" }
    $field = { param($line, $k) if ($line -match "\b$k=(\S+)") { $Matches[1] } else { '?' } }
    $na = { param($v, $f = 'N0', $suffix = '') if ($null -eq $v) { 'N/A' } else { $v.ToString($f) + $suffix } }
    $cloudRun = & $envv 'cloud_run'; $sql = & $envv 'cloud_sql'; $redis = & $envv 'redis'
    $rate = [int](& $envv 'var RATE'); $duration = ConvertTo-Seconds (& $envv 'var DURATION')
    $open = [int]$(if (& $envv 'var OPEN_SECONDS') { & $envv 'var OPEN_SECONDS' } else { 10 })
    $connect = ($Stages | Where-Object { $_.Name -eq 'connect' } | Select-Object -First 1)
    $limit = & $field $cloudRun 'concurrency'
    $tz = [TimeZoneInfo]::Local
    $local = { param($ms) [TimeZoneInfo]::ConvertTimeFromUtc([DateTimeOffset]::FromUnixTimeMilliseconds($ms).UtcDateTime, $tz) }
    $offset = $tz.GetUtcOffset((Get-Date)); $utc = 'UTC{0}{1:hh\:mm}' -f $(if ($offset -lt [TimeSpan]::Zero) { '-' } else { '+' }), $offset
    $kv = { param($k, $v) '  {0,-26}: {1}' -f $k, $v }
    $lines = @("PARKING SYSTEM - PERFORMANCE REPORT: $(Split-Path $Out -Leaf)", ('=' * 78))

    # A. Test configuration
    $lines += 'A. Test configuration'
    $lines += & $kv 'Environment' "GCP Cloud Run, $Region; load from k6 $(if (& $envv 'cloud_build') { 'on Cloud Build' } else { 'on the tester''s machine' })"
    $lines += & $kv 'Cloud Run revision' (& $field $cloudRun 'revision')
    $lines += & $kv 'Target' ('{0:N0} requests/s for {1} s (measured window)' -f $rate, $duration)
    $lines += & $kv 'Connection initialization' $(if ($connect) { '{0:N0} s before the window, not measured' -f (($connect.ToMs - $connect.FromMs) / 1000) }
        elseif ($Stages | Where-Object { $_.Name -eq 'open' }) { 'none (older run without a connect phase)' } else { 'not logged (k6 did not reach the measured window)' })
    $lines += & $kv 'Cloud Run instance' "$(& $field $cloudRun 'cpu') vCPU, $(& $field $cloudRun 'memory') memory, up to $limit concurrent requests"
    $lines += & $kv 'Cloud Run instances' "min $(& $field $cloudRun 'min'), max $(& $field $cloudRun 'max')"
    $lines += & $kv 'Cloud SQL' "$(& $field $sql 'tier'), max_connections $(& $field $sql 'max_connections')"
    $lines += & $kv 'Redis (Memorystore)' "$(& $field $redis 'tier') $(& $field $redis 'size'), $(& $field $redis 'version')"
    $lines += & $kv 'Workload' '70% reservations, 20% parking-space reads, 10% deposits; 80 parking spaces'

    # B. Throughput (measured window only)
    $target = $rate * $duration
    $completed = & $val 'completed_requests{window:measure}'
    $noResp = if ($null -ne $Unanswered) { $Unanswered } else { [double](& $val 'failure{kind:no_response}') }   # older runs: all of them
    $answeredInWindow = if ($null -ne $completed) { $completed - $noResp } else { $null }
    $achieved = if ($answeredInWindow) { 100 * $answeredInWindow / $target } else { $null }
    $sent = & $val 'started_iterations'
    $ok = [double](& $val 'success') + [double](& $val 'business')
    $phaseTps = { param($stage, $secs)
        $r = @($RunSeries | Where-Object { $_.stage -eq $stage })
        if ($r.Count -eq 0 -or $secs -le 0) { return $null }
        (($r | Measure-Object success, business, capacity, unexpected_http -Sum | Measure-Object Sum -Sum).Sum) / $secs }
    $lines += ''
    $lines += 'B. Throughput (measured window only: connection initialization and drain excluded)'
    $openTps = & $phaseTps 'open' $open
    $lines += & $kv 'Target TPS' ('{0:N0}' -f $rate)
    $lines += & $kv 'Actual average TPS' ('{0}   (requests answered within the window / {1} s)' -f (& $na $(if ($answeredInWindow) { $answeredInWindow / $duration }) 'N1'), $duration)
    $lines += & $kv 'Opening-phase TPS' ('{0}   (first {1} s, from 5-s samples)' -f (& $na $openTps 'N0'), $open)
    $lines += & $kv 'Steady-state TPS' ('{0}   (remaining {1} s, from 5-s samples)' -f (& $na (& $phaseTps 'steady' ($duration - $open)) 'N0'), ($duration - $open))
    $lines += & $kv 'Duration' "$duration seconds"
    $lines += & $kv 'Target requests' ('{0:N0}' -f $target)
    $lines += & $kv 'Answered in the window' ('{0}   (requests without an answer are not counted)' -f (& $na $answeredInWindow))
    $lines += & $kv 'Achievement' (& $na $achieved 'N2' '%')
    $lines += & $kv 'Acceptance criterion' 'average throughput at least 99% of the target (1% tolerance)'
    $tputResult = if ($null -eq $achieved) { 'N/A' } elseif ($achieved -ge 99) { 'ACHIEVED' } else { 'NOT ACHIEVED' }
    $lines += & $kv 'Result' $(if ($tputResult -eq 'ACHIEVED') { "ACHIEVED WITHIN TOLERANCE (average$(if ($openTps -and $openTps -lt 0.99 * $rate) { '; the opening phase was below the target' }))" } else { $tputResult })
    $lines += & $kv 'Request reliability' ('{0}   ({1:N0} answered with a success or an expected business rejection / {2} requests sent in the window)' -f
        (& $na $(if ($sent) { 100 * $ok / $sent }) 'N2' '%'), $ok, (& $na $sent))
    $lines += & $kv 'Reservation requests' ('{0} created (HTTP 201, repeats of a won reservation included), {1} expected rejections (space or vehicle already reserved)' -f
        (& $na (& $val 'success{name:reserve}')), (& $na (& $val 'business{name:reserve}')))

    # C. API response latency
    $latency = @(foreach ($e in @(@('reserve', 'Reservation'), @('spaces', 'Parking spaces'), @('deposit', 'Deposit'))) {
        $k = "http_req_duration{name:$($e[0])}"
        [pscustomobject]@{ Name = $e[1]; Avg = & $val $k 'avg'; P95 = & $val $k 'p(95)'; P99 = & $val $k 'p(99)' } })
    $lines += ''
    $lines += 'C. API response latency (measured by the k6 client, network time included; k6 threshold: p95 < 1,000 ms and p99 < 2,000 ms)'
    $lines += ('  {0,-16} {1,9} {2,9} {3,9}' -f 'Endpoint', 'Average', 'p95', 'p99')
    foreach ($l in $latency) {
        $lines += ('  {0,-16} {1,9} {2,9} {3,9}' -f $l.Name, (& $na $l.Avg 'N0' ' ms'), (& $na $l.P95 'N0' ' ms'), (& $na $l.P99 'N0' ' ms'))
    }

    # D. Reservation correctness and database consistency (booking-audit.sql after the run)
    $audit = if (Test-Path -LiteralPath "$Out.audit.txt") { @(Get-Content -LiteralPath "$Out.audit.txt") } else { @() }
    $rule = { param($text) $l = $audit | Where-Object { $_ -match "^$([regex]::Escape($text))\s+(\d+)\s*$" } | Select-Object -First 1
        if ($l -and $l -match '(\d+)\s*$') { [int]$Matches[1] } else { $null } }
    $doubleBooked = & $rule 'spaces booked twice on the same date'
    $twoSpaces = & $rule 'vehicles holding more than one space on the same date'
    $chargeA = & $rule 'reservation charges without a reservation'; $chargeB = & $rule 'reservations not charged exactly once at their price'
    $charges = if ($null -ne $chargeA -and $null -ne $chargeB) { $chargeA + $chargeB } else { $null }
    $balance = & $rule 'users whose balance differs from their ledger total'
    $persisted = $null; if (($audit -join "`n") -match 'all reservations for tomorrow \([^)]*\)\s+(\d+)') { $persisted = [int]$Matches[1] }
    $free = $null; $total = 80
    if (($LogLines -join "`n") -match 'spaces free' -and ($LogLines -join "`n") -match ': (\d+)/(\d+) spaces free') { $free = [int]$Matches[1]; $total = [int]$Matches[2] }
    $demo = if (($audit -join "`n") -match 'demo data check: (\S+)') { $Matches[1] } else { 'N/A' }
    $dbAudit = if (($audit -join "`n") -match 'database audit: (\S+)') { $Matches[1] } else { $null }
    $lines += ''
    $lines += 'D. Reservation correctness and database consistency (database audit after the run)'
    if ($audit.Count -eq 0) {
        $lines += "  not available: no audit file (run-load-test.ps1 verify $(Split-Path $Out -Leaf))"
    } else {
        $lines += & $kv 'Spaces free before test' ('{0} / {1}' -f (& $na $free), $total)
        $lines += & $kv 'Reserved spaces' ('{0} / {1}   (reservations persisted in the database)' -f (& $na $persisted), $total)
        $lines += & $kv 'Double bookings' ('{0}   (a space booked twice on the same date)' -f (& $na $doubleBooked))
        $lines += & $kv 'Duplicate bookings' ('{0}   (a vehicle holding more than one space on the same date)' -f (& $na $twoSpaces))
        $lines += & $kv 'Incorrect charges' ('{0}   (a reservation not charged exactly once, or a charge without a reservation)' -f (& $na $charges))
        $lines += & $kv 'Balance violations' ('{0}   (a balance different from its ledger total)' -f (& $na $balance))
        $lines += & $kv 'Database consistency' $(if ($dbAudit -eq 'CONSISTENT') { 'PASSED' } elseif ($dbAudit) { 'FAILED' } else { 'N/A' })
        $lines += & $kv 'Existing demo data' $demo
    }
    $correct = if ($null -eq $twoSpaces -or $null -eq $charges) { 'N/A' } elseif ($twoSpaces -eq 0 -and $charges -eq 0 -and ($null -eq $persisted -or $persisted -le $total)) { 'PASSED' } else { 'FAILED' }
    $noDouble = if ($null -eq $doubleBooked) { 'N/A' } elseif ($doubleBooked -eq 0) { 'PASSED' } else { 'FAILED' }
    $consistent = if ($null -eq $balance) { 'N/A' } elseif ($balance -eq 0 -and $dbAudit -eq 'CONSISTENT') { 'PASSED' } else { 'FAILED' }

    # E. Cloud Run autoscaling and F. resource utilization, from the saved Cloud Monitoring points (NAME.monitoring.csv)
    $points = @(Import-MonitoringPoints "$Out.monitoring.csv")
    $scaling = 'N/A'
    $lines += ''
    $lines += "E. Cloud Run autoscaling (Cloud Monitoring 1-minute points, tested revision; local time $utc)"
    if ($points.Count -eq 0) {
        $lines += "  not available: no monitoring data (run-load-test.ps1 monitor $(Split-Path $Out -Leaf))"
    } else {
        $tested = Get-TestedRevision $points (& $field $cloudRun 'revision')
        $rows = @(Get-MonitoringRows $points $Stages $tested | Where-Object { $null -ne $_.Instances })
        $first = ($Stages | Measure-Object FromMs -Minimum).Minimum; $last = ($Stages | Measure-Object ToMs -Maximum).Maximum
        $before = $rows | Where-Object { $_.EndMs -le $first } | Select-Object -Last 1
        $during = @($rows | Where-Object { $_.WindowSecs -gt 0 })
        $after = $rows | Where-Object { $_.EndMs - 60000 -ge $last } | Select-Object -Last 1
        $peak = $during | Sort-Object -Property @{ Expression = 'Instances'; Descending = $true }, @{ Expression = 'EndMs'; Descending = $false } | Select-Object -First 1
        $span = @($rows | Where-Object { (-not $before -or $_.EndMs -ge $before.EndMs) -and (-not $after -or $_.EndMs -le $after.EndMs) })
        $path = @(); foreach ($r in $span) { if ($path.Count -eq 0 -or $path[-1] -ne $r.Instances) { $path += $r.Instances } }
        $minute = { param($r) '{0:HH:mm}-{1:HH:mm}' -f (& $local ($r.EndMs - 60000)), (& $local $r.EndMs) }
        $scaling = if (-not $before -or -not $peak) { 'N/A' } elseif ($peak.Instances -gt $before.Instances) { 'DEMONSTRATED' } else { 'NOT OBSERVED' }
        $lines += & $kv 'Minimum instances' (& $field $cloudRun 'min')
        $lines += & $kv 'Maximum instances' (& $field $cloudRun 'max')
        $lines += & $kv 'Before the window' $(if ($before) { "$($before.Instances) ($(& $minute $before))" } else { 'N/A' })
        $lines += & $kv 'Peak during the window' $(if ($peak) { "$($peak.Instances) ($(& $minute $peak))" } else { 'N/A' })
        $lines += & $kv 'After the window' $(if ($after) { "$($after.Instances) ($(& $minute $after))" } else { 'N/A' })
        $lines += & $kv 'Scaling behavior' (($path | ForEach-Object { '{0:N0}' -f $_ }) -join ' -> ')
        $lines += & $kv 'Result' $(if ($scaling -eq 'DEMONSTRATED') { 'AUTOSCALING DEMONSTRATED' } elseif ($scaling -eq 'NOT OBSERVED') { 'NO SCALE-UP OBSERVED' } else { 'N/A' })
        $lines += ('  {0,-13} {1,9} {2,8} {3,11} {4,8} {5,12}   {6}' -f 'Minute', 'Instances', 'Req/s', 'Server p95', 'CPU p99', 'Concurrency', 'Stage')
        foreach ($r in $span) {
            $lines += ('  {0,-13} {1,9} {2,8} {3,11} {4,8} {5,12}   {6}' -f (& $minute $r), $r.Instances, (& $na $r.Rps), (& $na $r.P95 'N0' ' ms'),
                (& $na $r.Cpu99 'N0' '%'), $(if ($null -ne $r.Conc99) { '{0:N0}/{1}' -f $r.Conc99, $limit } else { 'N/A' }), $r.Mix)
        }
        $ups = @(); for ($i = 1; $i -lt $span.Count; $i++) { if ($span[$i].Instances -gt $span[$i - 1].Instances) { $ups += $span[$i] } }
        $lines += "  Observed: instances went $(($path | ForEach-Object { '{0:N0}' -f $_ }) -join ' -> ') around the measured window (CPU and concurrency above: p99 across instances)."
        if (@($span | Where-Object { $null -ne $_.Conc99 -and $limit -ne '?' -and $_.Conc99 -gt [double]$limit }).Count) {
            $lines += "  Cloud Monitoring estimates percentiles from histogram buckets: a concurrency above $limit means instances were at their limit."
        }
        if ($ups.Count -gt 0) {
            $concPct = ($ups | ForEach-Object { if ($null -ne $_.Conc99 -and $limit -ne '?') { 100 * $_.Conc99 / [double]$limit } } | Measure-Object -Maximum).Maximum
            $cpuPeak = ($ups | ForEach-Object { $_.Cpu99 } | Measure-Object -Maximum).Maximum
            $assoc = if ($concPct -ge 60 -and $cpuPeak -lt 60) { 'request concurrency rather than CPU' }
                elseif ($cpuPeak -ge 60 -and $concPct -lt 60) { 'CPU rather than request concurrency' }
                elseif ($cpuPeak -ge 60 -and $concPct -ge 60) { 'both CPU and request concurrency' }
                else { 'neither CPU nor request concurrency (both below 60% in the 1-minute data)' }
            $lines += ('  Inferred, not proven: in the scale-up minutes concurrency p99 reached about {0:N0}% of the per-instance limit and CPU p99 {1:N0}%:' -f $concPct, $cpuPeak)
            $lines += "  scaling appears associated with $assoc. One-minute metrics cannot show Cloud Run's exact trigger."
        }

        # F. Infrastructure resource utilization over the minutes that overlap the measured window
        $win = @(Get-MonitoringRows $points $Stages $tested | Where-Object { $_.WindowSecs -gt 0 })
        $stat = { param($p, $f = 'N0', $suffix = '') $v = @($win | ForEach-Object { $_.$p } | Where-Object { $null -ne $_ })
            if ($v.Count -eq 0) { return @('N/A', 'N/A') }
            $s = $v | Measure-Object -Average -Maximum; return @(($s.Average.ToString($f) + $suffix), ($s.Maximum.ToString($f) + $suffix)) }
        $rejected = ($win | ForEach-Object { $_.RedisRejected } | Where-Object { $null -ne $_ } | Measure-Object -Sum)
        $lines += ''
        $lines += "F. Infrastructure resource utilization (Cloud Monitoring, the $($win.Count) one-minute points overlapping the measured window;"
        $lines += '   the first and last of them also cover connection initialization or drain; average = mean of those minutes, peak = highest)'
        $lines += ('  {0,-44} {1,12} {2,12}' -f 'Resource', 'Average', 'Peak')
        foreach ($row in @(
                @('Cloud Run CPU (p99 across instances)', (& $stat 'Cpu99' 'N0' '%')),
                @('Cloud Run memory (p99 across instances)', (& $stat 'Mem99' 'N0' '%')),
                @("Cloud Run concurrency (p99, limit $limit)", (& $stat 'Conc99')),
                @('Cloud Run instances (active + idle)', (& $stat 'Instances' 'N1')),
                @('Cloud Run server latency p95', (& $stat 'P95' 'N0' ' ms')),
                @("Cloud SQL CPU ($(& $field $sql 'tier'))", (& $stat 'SqlCpu' 'N0' '%')),
                @("Cloud SQL connections (max $(& $field $sql 'max_connections'))", (& $stat 'SqlConn')),
                @('Cloud SQL transactions/s', (& $stat 'SqlTps' 'N1')),
                @("Redis CPU ($(& $field $redis 'tier') $(& $field $redis 'size'))", (& $stat 'RedisCpu' 'N3' ' cores')),
                @('Redis memory used', (& $stat 'RedisMem' 'N1' '%')),
                @('Redis operations (commands)/s', (& $stat 'Redis' 'N0')))) {
            $lines += ('  {0,-44} {1,12} {2,12}' -f $row[0], $row[1][0], $row[1][1])
        }
        $lines += ('  {0,-44} {1,12} {2,12}' -f 'Redis rejected connections (total)', '', $(if ($rejected.Count) { '{0:N0}' -f $rejected.Sum } else { 'N/A' }))
    }

    # Final system assessment: throughput and latency as measured numbers (no target in the requirements), PASS/FAIL
    # for the requirements
    $avgTps = if ($answeredInWindow) { $answeredInWindow / $duration } else { $null }
    $lines += ''
    $lines += 'FINAL SYSTEM ASSESSMENT'
    $lines += ('-' * 50)
    $lines += "  Average throughput                : $(if ($null -ne $avgTps) { '{0:N1} requests/s ({1:N2}% of the {2:N0} target)' -f $avgTps, $achieved, $rate } else { 'N/A' })"
    $lines += "  API latency p95 / p99             : $(($latency | ForEach-Object { '{0} {1} / {2}' -f $_.Name, (& $na $_.P95 'N0'), (& $na $_.P99 'N0' ' ms') }) -join ', ')"
    $lines += "  Reservation correctness checks    : $correct"
    $lines += "  Double-booking prevention         : $noDouble"
    $lines += "  Database consistency              : $consistent"
    $lines += "  Cloud Run autoscaling             : $scaling"
    $lines += ''
    $lines += 'Throughput and latency are shown as measured: the requirements set no target for them. Section B''s 1% tolerance'
    $lines += 'and section C''s thresholds are the test''s own references. The automated k6 benchmark thresholds and verdict are'
    $lines += "unchanged: $(Split-Path $Out -Leaf).diagnostics.txt."
    return $lines
}

function Format-Verdict([string]$K6Code) {
    # The benchmark verdict, from k6's exit code (a Cloud Build status is reported apart).
    return 'benchmark: ' + $(switch ($K6Code) {
            '0' { 'PASSED (k6 exit code 0: every threshold met)' }
            '99' { 'FAILED (k6 exit code 99: thresholds crossed, listed above)' }
            '' { 'UNKNOWN (no k6 exit code recorded)' }
            default { "ERROR (k6 exit code ${K6Code}: the run did not complete normally)" } })
}

function Invoke-Race {
    # The 8 PM race (race-test.js): -RaceUsers seeded users reserve at the same moment; then the board and every racer's
    # own reservation are checked through the API, and the database audit runs. k6 runs on this machine (about 3,000
    # requests in all). No Cloud Monitoring wait: its 1-minute points cannot resolve a race of a few seconds.
    if (-not $Name) { throw 'race needs a NAME, e.g.: run-load-test.ps1 race race-1000' }
    if ($InGcp) { throw 'race runs k6 on this machine (about 3,000 requests in all): leave out -InGcp.' }
    Assert-K6
    $url = Resolve-BaseUrl
    $seeded = Read-UsersFile
    if (-not $seeded) { throw 'No load-test users: use run-load-test.ps1 seed first.' }
    if ($RaceUsers -lt 1 -or $RaceUsers -gt $seeded.Count) { throw "-RaceUsers must be 1 to $($seeded.Count) (the seeded users)." }
    New-Item -ItemType Directory -Force $ResultsDir | Out-Null
    $out = Join-Path $ResultsDir $Name
    if (Test-Path "$out.json") { throw "gcp/results/$Name.json exists: choose another NAME." }
    Assert-EmptyLot

    $svc = Get-ServiceInfo
    @(
        'target=gcp', 'script=race-test.js', "name=$Name", "started=$((Get-Date).ToUniversalTime().ToString('o'))",
        "git=$(Get-GitRevision)", "k6=$(Get-NativeText k6 version)", "base_url=$url",
        "cloud_run=revision=$($svc.Revision) profiles=$($svc.Env['SPRING_PROFILES_ACTIVE']) cpu=$($svc.Cpu) memory=$($svc.Memory) concurrency=$($svc.Concurrency) min=$($svc.Min) max=$($svc.Max) pool=$($svc.Env['DB_POOL_SIZE']) permits=$($svc.Env['PARKING_CONCURRENCY_RESERVATIONPERMITS_PERMITS'])",
        "cloud_sql=$(Get-SqlSummary)", "redis=$(Get-RedisSummary)",
        "users=$($seeded.Count) batch=$($seeded.Tag) tokens_expire=$($seeded.ExpiresAt)",
        "var RACE_USERS=$RaceUsers"
    ) | Out-File -FilePath "$out.env.txt" -Encoding utf8

    Write-Host "== Race: $RaceUsers users reserve at the same moment, about 30 s from now (they get ready first)"
    $started = (Get-Date).ToUniversalTime()
    $code = Invoke-K6 'race-test.js' $out @{ BASE_URL = $url; USERS_FILE = (ConvertTo-K6Path $UsersFile); RACE_USERS = $RaceUsers }
    $ended = (Get-Date).ToUniversalTime()
    @("run_started=$($started.ToString('o'))", "run_ended=$($ended.ToString('o'))", "k6_exit_code=$code") |
        Out-File -FilePath "$out.env.txt" -Encoding utf8 -Append
    if (-not (Test-Path "$out.json")) { throw "k6 wrote no summary (exit code $code): see gcp/results/$Name.txt" }
    Invoke-Verify "$out.audit.txt"
    Invoke-RaceReport
    Write-Host '== The lot is full now: run-load-test.ps1 reset before the next test. End of session: run-load-test.ps1 cleanup'
}

function Invoke-RaceReport {
    $out = Join-Path $ResultsDir $Name
    if (-not (Test-Path "$out.json")) { throw "gcp/results/$Name.json not found." }
    $m = (Get-Content -LiteralPath "$out.json" -Raw | ConvertFrom-Json).metrics
    function Get-Metric([string]$Metric, [string]$Field = 'count') {
        $v = $m.$Metric
        if ($null -eq $v -or $null -eq $v.$Field) { return 0 }
        return [double]$v.$Field
    }
    $racers = [int](Get-EnvValue "$out.env.txt" 'var RACE_USERS')
    $late = Get-Metric 'late_starters'
    $lines = @(
        "== $Name (GCP Cloud Run): race-test.js, $racers users reserving at the same moment for 80 spaces",
        "target: $(Get-EnvValue "$out.env.txt" 'base_url')",
        "cloud run: $(Get-EnvValue "$out.env.txt" 'cloud_run')",
        "users: $(Get-EnvValue "$out.env.txt" 'users'); git $(Get-EnvValue "$out.env.txt" 'git'); $(Get-EnvValue "$out.env.txt" 'k6')",
        ("racers: {0}, ready before the race: {1}; first clicks sent {2:N0} ms after the race moment at the latest (p95 {3:N0} ms)" -f
            $racers, ($racers - $late), (Get-Metric 'race_click_offset' 'max'), (Get-Metric 'race_click_offset' 'p(95)')),
        ("outcome: {0} won, {1} lost (lot full), {2} unexpected; {3} retries on a taken space, {4} same-request retries (network error or 503)" -f
            (Get-Metric 'spaces_won'), (Get-Metric 'race_lost'), (Get-Metric 'unexpected_outcomes'), (Get-Metric 'space_taken_retries'), (Get-Metric 'same_request_retries')),
        'latency (ms)                          p95      p99      max      med')
    foreach ($row in @(@('reserve, all attempts', 'http_req_duration{name:race_reserve}'), @('reserve, first click', 'http_req_duration{name:race_reserve,attempt:first}'),
            @('board read during the race', 'http_req_duration{name:race_board}'), @('race moment -> won', 'race_time_to_result{outcome:won}'),
            @('race moment -> lost', 'race_time_to_result{outcome:lost}'))) {
        $lines += ('  {0,-32} {1,8:N0} {2,8:N0} {3,8:N0} {4,8:N0}' -f $row[0], (Get-Metric $row[1] 'p(95)'), (Get-Metric $row[1] 'p(99)'), (Get-Metric $row[1] 'max'), (Get-Metric $row[1] 'med'))
    }
    $lines += "failed reserve requests (network errors, 503, other non-409): $('{0:P2}' -f (Get-Metric 'http_req_failed{name:race_reserve}' 'value'))"
    # The board and the checks, as race-test.js printed them after the race.
    $txt = if (Test-Path "$out.txt") { Get-Content -LiteralPath "$out.txt" } else { @() }
    $lines += @($txt | ForEach-Object { if ($_ -match 'msg="race: (.*)" source=console') { $Matches[1] } })
    $lines += 'thresholds crossed:'
    $crossed = @()
    foreach ($p in $m.PSObject.Properties) {
        if ($p.Value.thresholds) {
            foreach ($t in $p.Value.thresholds.PSObject.Properties) { if ($t.Value -eq $true) { $crossed += "  $($p.Name)  $($t.Name)" } }
        }
    }
    if ($crossed.Count -eq 0) { $lines += '  none' } else { $lines += $crossed }
    $lines += Format-Verdict "$(Get-EnvValue "$out.env.txt" 'k6_exit_code')"
    if (Test-Path "$out.audit.txt") { $lines += Get-Content -LiteralPath "$out.audit.txt" | Where-Object { $_ -match 'database audit|demo data check' } }
    $lines | ForEach-Object { Write-Host $_ }
    $lines | Out-File -FilePath "$out.report.txt" -Encoding utf8
}

function Invoke-Cleanup {
    Write-Host '== Cleanup (end of session): minimum instances back to 1; removes ALL load-test users (gcplt-*) and their vehicles,'
    Write-Host '   wallets, ledger rows and reservations; clears the Redis cache of their dates and replaces the instances.'
    Write-Host '   Demo, teammate and smoke-test data are never selected (strict username pattern, cleanup-test-data.sql).'
    Wait-Quiet
    New-Item -ItemType Directory -Force $PrivateDir | Out-Null
    Open-Tunnel -WithRedis
    try {
        Write-Host (Format-Rows (Invoke-Psql 'check-test-data.sql'))
        if (-not $Force) {
            $answer = Read-Host '   Type CLEANUP to continue'
            if ($answer -cne 'CLEANUP') { Write-Host '   cancelled'; return }
        }
        # End of the session: back to the normal minimum first (service level: immediate, no new revision), so the
        # revision replacement below starts 1 instance instead of 8.
        Write-Host "  minimum instances back to $NormalMinInstances"
        $ErrorActionPreference = 'Continue'
        & gcloud run services update $Service --region $Region --project $ProjectId --min $NormalMinInstances --quiet
        if ($LASTEXITCODE -ne 0) { throw 'gcloud run services update --min failed: use run-load-test.ps1 cleanup again.' }
        $ErrorActionPreference = 'Stop'
        $seeded = Read-UsersFile   # one token, kept in memory to check what it still opens once its user is gone
        $result = Invoke-Psql 'cleanup-test-data.sql'
        Write-Host (Format-Rows $result)
        Reset-ReservationCache $result[0].reservation_dates
        if (Test-Path $UsersFile) { Remove-Item -LiteralPath $UsersFile -Force }
        # -InGcp leftovers (interrupted runs): local staging copies of the tokens, and anything still uploaded.
        Get-ChildItem -LiteralPath $PrivateDir -Directory -Filter 'cloudbuild-*' | Remove-Item -Recurse -Force
        $null = Remove-BuildUpload "gs://$BuildBucket/loadtest"
        $after = Invoke-Psql 'check-test-data.sql'
        Write-Host (Format-Rows $after)
        Write-Host (Compare-Fingerprint $after)
        if ($seeded) { Test-TokenAfterCleanup $seeded }
    } finally {
        Close-Tunnel
    }
}

function Test-TokenAfterCleanup($Seeded) {
    # The load-test tokens are stateless JWTs (HS256, signed by the service, valid 12 h) and the service keeps no
    # revocation list: deleting their users does not invalidate them. Shows what one of them still opens.
    $status = @{}
    foreach ($path in '/api/wallet', '/api/spaces') {
        try {
            $response = Invoke-WebRequest -Uri "$($Seeded.BaseUrl)$path" -Headers @{ Authorization = "Bearer $($Seeded.FirstToken)" } -UseBasicParsing -TimeoutSec 30
            $status[$path] = [int]$response.StatusCode
        } catch {
            $status[$path] = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
        }
    }
    Write-Host "== Load-test token after cleanup: GET /api/wallet -> $($status['/api/wallet']), GET /api/spaces -> $($status['/api/spaces'])"
    if ($status['/api/spaces'] -eq 200) {
        Write-Host "   NOT revoked: until it expires ($($Seeded.ExpiresAt)) a load-test token still reads the lot board; anything that needs its user fails (the rows are gone)." -ForegroundColor Yellow
    } elseif ($status['/api/spaces'] -eq 401) {
        Write-Host '   rejected (401): the load-test tokens no longer work.'
    } else {
        Write-Host '   unexpected answer: check by hand.' -ForegroundColor Yellow
    }
}

if ($Action -ne 'reset' -and ($MinInstances -ne '' -or $InstancesOnly)) {
    throw '-MinInstances and -InstancesOnly belong to reset (run never changes or waits for instances): run-load-test.ps1 reset -MinInstances N'
}
switch ($Action) {
    'preflight' { Invoke-Preflight }
    'seed' { Invoke-Seed }
    'reset' { Invoke-Reset }
    'run' { Invoke-Run }
    'race' { Invoke-Race }
    'report' {
        $envFile = Join-Path $ResultsDir "$Name.env.txt"
        # race-gcp.js: the race script's name before infra/ was reorganized, still in older result files.
        if ((Test-Path $envFile) -and (Get-EnvValue $envFile 'script') -in @('race-test.js', 'race-gcp.js')) { Invoke-RaceReport } else { Invoke-Report }
    }
    'monitor' { Invoke-Monitor }
    'verify' { $file = ''; if ($Name) { $file = Join-Path $ResultsDir "$Name.audit.txt" }; Invoke-Verify $file }
    'cleanup' { Invoke-Cleanup }
}
