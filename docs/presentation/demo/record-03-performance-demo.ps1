<#
.SYNOPSIS
    Video 03 (prepared 1,500 requests/s spike + Cloud Monitoring + data integrity): capture the real run step by step,
    then render.

.DESCRIPTION
    Wraps EXISTING commands only: vm-spike-test.ps1 reset / run-prepared, run-load-test.ps1 preflight,
    vm-load-test.ps1 verify, and the custom Cloud Monitoring dashboard (infra/gcp/monitoring). Steps, in order (see
    recording-guide.md for the session preparation and approvals):

      reset           GCP       : vm-spike-test.ps1 reset -MinInstances 3 (removes and refunds the load-test
                                  reservations, clears their Redis cache, new revision, waits for 3 instances).
                                  Captured as raw evidence; not part of the video
      login           local+GCP : one-time Google sign-in in the recorder's own Chrome profile (.work\chrome-gcp)
      preflight       GCP read  : run-load-test.ps1 preflight (Cloud Run CPU, memory, min/max, concurrency, CPU throttling)
      console-before  GCP read  : the dashboard for the last 20 minutes, filtered to the revision that will be tested
      run-prepared    GCP COST  : vm-spike-test.ps1 run-prepared NAME, unchanged: its 20 s read-only preparation (not
                                  measured), then the measured 1,500/s for 180 s from the VM, then its collect
      console-after   GCP read  : first checks with the Cloud Monitoring API that every metric on the recorded panels
                                  has points up to the end of the range (no fixed delay; raw\NAME\monitoring-ready.json),
                                  then records the dashboard for the run's time range, filtered to the run's revision
      verify          GCP read  : vm-load-test.ps1 verify (read-only audit; console only, NAME.audit.txt untouched)
      evidence        local     : copies infra/load-test/vm-gcp/results/prepared-spike/NAME.* into raw/NAME/results/
      render          local     : builds 03-performance-demo.mp4 from raw/NAME/ (repeatable)

.EXAMPLE
    .\docs\presentation\demo\record-03-performance-demo.ps1 preflight
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [ValidateSet('reset', 'login', 'preflight', 'console-before', 'run-prepared', 'console-after', 'verify', 'evidence', 'render')]
    [string]$Step,
    [string]$Name = 'vm-spike-video03',
    [string]$Output,
    [int]$BeforeMinutes = 5,          # console-after: range starts this long before the run (preparation included)
    [int]$AfterMinutes = 4,           # console-after: range ends this long after the run; instances must be reported up to it
    [int]$MetricsTimeoutMinutes = 20  # console-after: stop (nothing recorded) if the metrics are still incomplete then
)

$ErrorActionPreference = 'Stop'
$demo = $PSScriptRoot
$repo = (Resolve-Path (Join-Path $demo '..\..\..')).Path
$python = Join-Path $demo '.work\venv\Scripts\python.exe'
$tools = Join-Path $demo 'tools'
$raw = Join-Path $demo "raw\$Name"
$results = Join-Path $repo 'infra\load-test\vm-gcp\results\prepared-spike'
$project = 'parking-project-demo-2026'
$service = 'parking-reservation'
$region = 'asia-southeast1'
if (-not $Output) { $Output = Join-Path $demo '03-performance-demo.mp4' }
if (-not (Test-Path $python)) { throw 'Recorder venv missing: run .\docs\presentation\demo\record-01-functional-demo.ps1 once, or see recording-guide.md.' }
New-Item -ItemType Directory -Force $raw | Out-Null

# Dashboard panels visited after the run (titles exactly as in infra/gcp/monitoring/parking-dashboard.json).
$panels = @(
    @{ title = 'Requests/s by response class'; mark = 'requests'; hold = 4.5 },
    @{ title = 'Server latency p95 / p99 (all endpoints merged)'; mark = 'latency'; hold = 3.5 },
    @{ title = 'Instances (active + idle, most in the minute)'; mark = 'instances'; hold = 5.5 },
    @{ title = 'Concurrent requests per instance (p50 / p99 across instances)'; mark = 'concurrency'; hold = 3 },
    @{ title = 'CPU utilization (p50 / p99 across instances)'; mark = 'cpu'; hold = 3.5 },
    @{ title = 'Memory utilization (p99 across instances)'; mark = 'memory'; hold = 2.5 },
    @{ title = 'Cloud SQL connections (server processes, most in the minute)'; mark = 'sql'; hold = 3.5 },
    @{ title = 'Cloud SQL CPU utilization (most in the minute)'; mark = 'sqlcpu'; hold = 2.5 },
    @{ title = 'Redis CPU (cores used = CPU seconds per second)'; mark = 'redis'; hold = 3 },
    @{ title = 'Redis connected clients (most in the minute)'; mark = 'redisclients'; hold = 3.5 }
)

function Invoke-Tool([string]$Script, [string[]]$Arguments) {
    Push-Location $tools
    try { & $python $Script @Arguments; if ($LASTEXITCODE -ne 0) { throw "$Script failed (exit code $LASTEXITCODE)." } }
    finally { Pop-Location }
}

function Write-Plan([string]$Label, $Panels) {
    # The panel list goes through a file: Windows PowerShell 5.1 mangles quotes in native-command arguments.
    $file = Join-Path $raw "$Label.plan.json"
    [IO.File]::WriteAllText($file, (ConvertTo-Json -Depth 3 @($Panels)), (New-Object Text.UTF8Encoding $false))
    return $file
}

function Get-EnvLine([string]$Key) {
    $envFile = Join-Path $results "$Name.env.txt"
    if (-not (Test-Path $envFile)) { throw "$envFile not found: run the run-prepared step first." }
    $line = Get-Content $envFile | Where-Object { $_ -like "$Key=*" } | Select-Object -Last 1
    if (-not $line) { throw "$Key not found in $envFile" }
    return $line.Substring($Key.Length + 1)
}

function ConvertFrom-Utc([string]$Text) {
    return [DateTime]::Parse($Text, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]'AdjustToUniversal, AssumeUniversal')
}

function Get-Minute([DateTime]$Time, [switch]$Up) {
    $m = New-Object DateTime ($Time.Year, $Time.Month, $Time.Day, $Time.Hour, $Time.Minute, 0, [DateTimeKind]::Utc)
    if ($Up -and $m -lt $Time) { $m = $m.AddMinutes(1) }
    return $m
}

function Get-MonitoringToken {
    # Only for the read-only timeSeries queries below; never printed or written.
    # The whole output first: Select-Object -First in the pipeline would stop gcloud early and spoil its exit code.
    $ErrorActionPreference = 'Continue'
    $lines = @(& gcloud auth print-access-token 2>$null)
    $code = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    $token = $lines | Select-Object -First 1
    if ($code -ne 0 -or -not $token) { throw 'gcloud auth print-access-token failed: gcloud auth login, then run this step again.' }
    return "$token".Trim()
}

function Test-MonitoringData([string]$Revision, [DateTime]$From, [DateTime]$WindowEnd, [DateTime]$RangeEnd) {
    # The metrics of the recorded panels, queried as the dashboard charts them (1-minute alignment). Request-driven
    # Cloud Run metrics have points only while requests are served: they must reach the minute in which the measured
    # window ended. Continuous metrics (instances, Cloud SQL, Redis) must reach the end of the recorded range, so the
    # charts show the minutes after the run too.
    $run = "resource.type=`"cloud_run_revision`" AND resource.labels.service_name=`"$service`" AND resource.labels.revision_name=`"$Revision`""
    $sql = "resource.type=`"cloudsql_database`" AND resource.labels.database_id=`"${project}:parking-db`""
    $redis = "resource.type=`"redis_instance`" AND resource.labels.instance_id=`"projects/$project/locations/$region/instances/parking-redis`""
    $windowMinute = Get-Minute $WindowEnd -Up
    $checks = @(
        @('Requests/s', $run, 'run.googleapis.com/request_count', 'ALIGN_RATE', $windowMinute),
        @('Server latency', $run, 'run.googleapis.com/request_latencies', 'ALIGN_DELTA', $windowMinute),
        @('Concurrent requests', $run, 'run.googleapis.com/container/max_request_concurrencies', 'ALIGN_DELTA', $windowMinute),
        @('CPU utilization', $run, 'run.googleapis.com/container/cpu/utilizations', 'ALIGN_DELTA', $windowMinute),
        @('Memory utilization', $run, 'run.googleapis.com/container/memory/utilizations', 'ALIGN_DELTA', $windowMinute),
        @('Instances', $run, 'run.googleapis.com/container/instance_count', 'ALIGN_MAX', $RangeEnd),
        @('Cloud SQL connections', $sql, 'cloudsql.googleapis.com/database/postgresql/num_backends', 'ALIGN_MAX', $RangeEnd),
        @('Cloud SQL CPU', $sql, 'cloudsql.googleapis.com/database/cpu/utilization', 'ALIGN_MAX', $RangeEnd),
        @('Redis CPU', $redis, 'redis.googleapis.com/stats/cpu_utilization', 'ALIGN_RATE', $RangeEnd),
        @('Redis connected clients', $redis, 'redis.googleapis.com/clients/connected', 'ALIGN_MAX', $RangeEnd))
    $token = Get-MonitoringToken
    $fmt = 'yyyy-MM-ddTHH:mm:ssZ'
    $rows = foreach ($c in $checks) {
        $filter = "$($c[1]) AND metric.type=`"$($c[2])`""
        $q = @("filter=$([uri]::EscapeDataString($filter))",
            "interval.startTime=$($From.ToString($fmt))", "interval.endTime=$($RangeEnd.AddMinutes(2).ToString($fmt))",
            'aggregation.alignmentPeriod=60s', "aggregation.perSeriesAligner=$($c[3])")
        $r = Invoke-RestMethod -Headers @{ Authorization = "Bearer $token"; 'x-goog-user-project' = $project } `
            -Uri ("https://monitoring.googleapis.com/v3/projects/$project/timeSeries?" + ($q -join '&'))
        $ends = @(@($r.timeSeries) | Where-Object { $_ } | ForEach-Object { @($_.points) } | ForEach-Object { ConvertFrom-Utc $_.interval.endTime })
        $latest = if ($ends.Count -gt 0) { ($ends | Measure-Object -Maximum).Maximum } else { $null }
        [pscustomobject]@{
            panel = $c[0]; metric = $c[2]; points = $ends.Count
            required = $c[4].ToString($fmt); latest = if ($latest) { $latest.ToString($fmt) } else { '' }
            ready = [bool]($latest -and $latest -ge $c[4])
        }
    }
    return @($rows)
}

switch ($Step) {
    'reset' {
        Invoke-Tool 'capture_run.py' @('--out', $raw, '--step', 'reset', '--', 'infra/load-test/vm-gcp/vm-spike-test.ps1', 'reset', '-MinInstances', '3')
    }
    'login' {
        Invoke-Tool 'live_capture.py' @('console-login')
    }
    'preflight' {
        Invoke-Tool 'capture_run.py' @('--out', $raw, '--step', 'preflight', '--', 'infra/load-test/gcp/run-load-test.ps1', 'preflight')
    }
    'console-before' {
        $log = Join-Path $raw 'preflight.terminal.log'
        if (-not (Test-Path $log)) { throw 'Run the preflight step first (it names the revision that will be tested).' }
        $m = Select-String -LiteralPath $log -Pattern 'revision (parking-reservation-\S+?),' | Select-Object -First 1
        if (-not $m) { throw "No serving revision found in $log." }
        $revision = $m.Matches[0].Groups[1].Value
        $end = Get-Minute ([DateTime]::UtcNow) -Up
        $plan = Write-Plan 'console-before' @(@{ title = 'Instances (active + idle, most in the minute)'; mark = 'instances'; hold = 6 })
        Invoke-Tool 'live_capture.py' @('console', '--out', $raw, '--label', 'console-before', '--revision', $revision,
            '--start', $end.AddMinutes(-20).ToString('yyyy-MM-ddTHH:mm:00Z'), '--end', $end.ToString('yyyy-MM-ddTHH:mm:00Z'),
            '--plan-file', $plan)
    }
    'run-prepared' {
        Invoke-Tool 'capture_run.py' @('--out', $raw, '--step', 'run-prepared', '--', 'infra/load-test/vm-gcp/vm-spike-test.ps1', 'run-prepared', $Name)
    }
    'console-after' {
        $started = ConvertFrom-Utc (Get-EnvLine 'run_started')       # the preparation's start (run-spike.sh)
        $ended = ConvertFrom-Utc (Get-EnvLine 'run_ended')
        $revision = ((Get-EnvLine 'cloud_run') -split ' ')[0] -replace '^revision=', ''
        $k6log = Join-Path $results "$Name.k6.log"
        $ws = Select-String -LiteralPath $k6log -Pattern 'window-start=(\d+)' | Select-Object -First 1
        if (-not $ws) { throw "No window-start in ${k6log}: the measured scenario did not start." }
        $windowStart = [DateTimeOffset]::FromUnixTimeMilliseconds([long]$ws.Matches[0].Groups[1].Value).UtcDateTime
        $duration = [int]((Get-EnvLine 'var DURATION') -replace 's$', '')
        $windowEnd = $windowStart.AddSeconds($duration)
        $from = (Get-Minute $started).AddMinutes(-$BeforeMinutes)
        $to = (Get-Minute $ended -Up).AddMinutes($AfterMinutes)
        Write-Host "Revision $revision; measured window $($windowStart.ToString('HH:mm:ss'))-$($windowEnd.ToString('HH:mm:ss')) UTC; Console range $($from.ToString('HH:mm'))-$($to.ToString('HH:mm')) UTC"
        $deadline = [DateTime]::UtcNow.AddMinutes($MetricsTimeoutMinutes)
        while ($true) {
            $rows = Test-MonitoringData $revision $from $windowEnd $to
            $pending = @($rows | Where-Object { -not $_.ready })
            $stamp = [DateTime]::UtcNow.ToString('HH:mm:ss')
            Write-Host "[$stamp] Cloud Monitoring: $($rows.Count - $pending.Count)/$($rows.Count) panels have points up to their required minute$(if ($pending.Count) { '; waiting for: ' + (($pending | ForEach-Object { "$($_.panel) (latest $(if ($_.latest) { $_.latest } else { 'none' }), need $($_.required))" }) -join ', ') })"
            [IO.File]::WriteAllText((Join-Path $raw 'monitoring-ready.json'), (ConvertTo-Json -Depth 3 ([ordered]@{
                checked = [DateTime]::UtcNow.ToString('o'); revision = $revision; measuredWindowStart = $windowStart.ToString('o')
                measuredWindowEnd = $windowEnd.ToString('o'); runStarted = $started.ToString('o'); runEnded = $ended.ToString('o')
                rangeStart = $from.ToString('o'); rangeEnd = $to.ToString('o'); panels = $rows })), (New-Object Text.UTF8Encoding $false))
            if ($pending.Count -eq 0) { break }
            if ([DateTime]::UtcNow -gt $deadline) { throw "Cloud Monitoring metrics still incomplete after $MetricsTimeoutMinutes min: nothing recorded (see $raw\monitoring-ready.json)." }
            Start-Sleep -Seconds 30
        }
        Invoke-Tool 'live_capture.py' @('console', '--out', $raw, '--label', 'console-after', '--revision', $revision,
            '--start', $from.ToString('yyyy-MM-ddTHH:mm:00Z'), '--end', $to.ToString('yyyy-MM-ddTHH:mm:00Z'),
            '--plan-file', (Write-Plan 'console-after' $panels))
    }
    'verify' {
        Invoke-Tool 'capture_run.py' @('--out', $raw, '--step', 'verify', '--', 'infra/load-test/vm-gcp/vm-load-test.ps1', 'verify')
    }
    'evidence' {
        $files = @(Get-ChildItem -LiteralPath $results -Filter "$Name.*" -File)
        if ($files.Count -eq 0) { throw "No results named $Name in $results (has collect finished?)." }
        $dest = New-Item -ItemType Directory -Force (Join-Path $raw 'results')
        $files | Copy-Item -Destination $dest -Force
        Write-Host "copied $($files.Count) result files to $dest"
    }
    'render' {
        Invoke-Tool 'video03.py' @('render', '--raw', $raw, '--name', $Name, '--out', $Output)
    }
}
