<#
.SYNOPSIS
    Video 04 (the Video 03 test on the smaller Cloud SQL tier): the two steps Video 03's recorder does not have, and the
    render.

.DESCRIPTION
    The run itself is captured with record-03-performance-demo.ps1 -Name <NAME> (reset, login, preflight,
    console-before, run-prepared, console-after, verify, evidence), unchanged. This script adds:

      sql-config   GCP read : tools/show-cloud-sql-config.ps1 captured with tools/capture_run.py (tier, vCPU, memory,
                              max_connections) into raw\NAME\sql-config.*
      sql-metrics  GCP read : Cloud Monitoring API, 1-minute points of Cloud SQL CPU, memory, connections, transactions
                              and swap for the new run's window and for Video 03's window, into raw\NAME\sql-metrics.json
                              (the custom dashboard has no Cloud SQL memory panel). The access token is never written.
      render       local    : tools/video04.py builds 04-sql-downgrade-comparison.mp4 (repeatable, no GCP)

.EXAMPLE
    .\docs\presentation\demo\record-04-sql-downgrade.ps1 sql-config
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [ValidateSet('sql-config', 'sql-metrics', 'render')]
    [string]$Step,
    [string]$Name = 'vm-spike-sqldown-video04',
    [string]$BeforeName = 'vm-spike-video03',
    [string]$Output
)

$ErrorActionPreference = 'Stop'
$demo = $PSScriptRoot
$repo = (Resolve-Path (Join-Path $demo '..\..\..')).Path
$python = Join-Path $demo '.work\venv\Scripts\python.exe'
$tools = Join-Path $demo 'tools'
$raw = Join-Path $demo "raw\$Name"
$beforeRaw = Join-Path $demo "raw\$BeforeName"
$results = Join-Path $repo 'infra\load-test\vm-gcp\results\prepared-spike'
$project = 'parking-project-demo-2026'
if (-not $Output) { $Output = Join-Path $demo '04-sql-downgrade-comparison.mp4' }
if (-not (Test-Path $python)) { throw 'Recorder venv missing: run .\docs\presentation\demo\record-01-functional-demo.ps1 once, or see recording-guide.md.' }
New-Item -ItemType Directory -Force $raw | Out-Null

function Invoke-Tool([string]$Script, [string[]]$Arguments) {
    Push-Location $tools
    try { & $python $Script @Arguments; if ($LASTEXITCODE -ne 0) { throw "$Script failed (exit code $LASTEXITCODE)." } }
    finally { Pop-Location }
}

function Get-EnvValue([string]$EnvFile, [string]$Key) {
    if (-not (Test-Path $EnvFile)) { throw "$EnvFile not found." }
    $line = Get-Content $EnvFile | Where-Object { $_ -like "$Key=*" } | Select-Object -Last 1
    if (-not $line) { throw "$Key not found in $EnvFile" }
    return $line.Substring($Key.Length + 1)
}

function ConvertFrom-Utc([string]$Text) {
    return [DateTime]::Parse($Text, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]'AdjustToUniversal, AssumeUniversal')
}

function Get-RunWindow([string]$EnvFile, [string]$K6Log) {
    $started = ConvertFrom-Utc (Get-EnvValue $EnvFile 'run_started')
    $ended = ConvertFrom-Utc (Get-EnvValue $EnvFile 'run_ended')
    $ws = Select-String -LiteralPath $K6Log -Pattern 'window-start=(\d+)' | Select-Object -First 1
    if (-not $ws) { throw "No window-start in $K6Log." }
    $windowStart = [DateTimeOffset]::FromUnixTimeMilliseconds([long]$ws.Matches[0].Groups[1].Value).UtcDateTime
    $duration = [int]((Get-EnvValue $EnvFile 'var DURATION') -replace 's$', '')
    return [pscustomobject]@{ Started = $started; Ended = $ended; WindowStart = $windowStart; WindowEnd = $windowStart.AddSeconds($duration) }
}

function Get-SqlSeries([string]$Token, [DateTime]$From, [DateTime]$To) {
    $sql = "resource.type=`"cloudsql_database`" AND resource.labels.database_id=`"${project}:parking-db`""
    $metrics = @(
        @('cpu_utilization', 'cloudsql.googleapis.com/database/cpu/utilization', 'ALIGN_MAX', ''),
        @('memory_usage_bytes', 'cloudsql.googleapis.com/database/memory/usage', 'ALIGN_MAX', ''),
        @('memory_utilization', 'cloudsql.googleapis.com/database/memory/utilization', 'ALIGN_MAX', ''),
        @('memory_quota_bytes', 'cloudsql.googleapis.com/database/memory/quota', 'ALIGN_MAX', ''),
        @('connections_parking', 'cloudsql.googleapis.com/database/postgresql/num_backends', 'ALIGN_MAX', ' AND metric.labels.database="parking"'),
        @('transactions_per_s', 'cloudsql.googleapis.com/database/postgresql/transaction_count', 'ALIGN_RATE', ''),
        @('swap_pages_out', 'cloudsql.googleapis.com/database/swap/pages_swapped_out_count', 'ALIGN_DELTA', ''),
        @('swap_bytes_used', 'cloudsql.googleapis.com/database/swap/bytes_used', 'ALIGN_MAX', ''))
    $fmt = 'yyyy-MM-ddTHH:mm:ssZ'
    $out = [ordered]@{}
    foreach ($m in $metrics) {
        $filter = $sql + ' AND metric.type="' + $m[1] + '"' + $m[3]
        $q = @("filter=$([uri]::EscapeDataString($filter))",
            "interval.startTime=$($From.ToString($fmt))", "interval.endTime=$($To.ToString($fmt))",
            'aggregation.alignmentPeriod=60s', "aggregation.perSeriesAligner=$($m[2])", 'aggregation.crossSeriesReducer=REDUCE_SUM')
        $r = Invoke-RestMethod -Headers @{ Authorization = "Bearer $Token"; 'x-goog-user-project' = $project } `
            -Uri ("https://monitoring.googleapis.com/v3/projects/$project/timeSeries?" + ($q -join '&'))
        $points = @(@($r.timeSeries) | Where-Object { $_ } | ForEach-Object { @($_.points) } | ForEach-Object {
            [ordered]@{ minuteEnd = $_.interval.endTime; value = [double]("$($_.value.doubleValue)$($_.value.int64Value)") } } |
            Sort-Object { $_.minuteEnd })
        $out[$m[0]] = [ordered]@{ metric = $m[1]; aligner = $m[2]; points = $points }
    }
    return $out
}

switch ($Step) {
    'sql-config' {
        Invoke-Tool 'capture_run.py' @('--out', $raw, '--step', 'sql-config', '--', 'docs/presentation/demo/tools/show-cloud-sql-config.ps1')
    }
    'sql-metrics' {
        $ErrorActionPreference = 'Continue'
        $lines = @(& gcloud auth print-access-token 2>$null)
        $code = $LASTEXITCODE
        $ErrorActionPreference = 'Stop'
        $token = "$($lines | Select-Object -First 1)".Trim()
        if ($code -ne 0 -or -not $token) { throw 'gcloud auth print-access-token failed: gcloud auth login, then run this step again.' }
        $runs = [ordered]@{}
        foreach ($pair in @(@('before', $BeforeName, (Join-Path $beforeRaw 'results')), @('after', $Name, $results))) {
            $w = Get-RunWindow (Join-Path $pair[2] "$($pair[1]).env.txt") (Join-Path $pair[2] "$($pair[1]).k6.log")
            $from = $w.Started.AddMinutes(-5); $to = $w.Ended.AddMinutes(5)
            $runs[$pair[0]] = [ordered]@{
                run = $pair[1]; preparationStart = $w.Started.ToString('o'); measuredWindowStart = $w.WindowStart.ToString('o')
                measuredWindowEnd = $w.WindowEnd.ToString('o'); runEnded = $w.Ended.ToString('o')
                queryFrom = $from.ToString('o'); queryTo = $to.ToString('o'); series = (Get-SqlSeries $token $from $to)
            }
            Write-Host "$($pair[0]): $($pair[1]) window $($w.WindowStart.ToString('HH:mm:ss'))-$($w.WindowEnd.ToString('HH:mm:ss')) UTC, $(@($runs[$pair[0]].series.Keys).Count) metrics"
        }
        $doc = [ordered]@{ fetched = [DateTime]::UtcNow.ToString('o'); source = 'Cloud Monitoring API, 1-minute alignment (read-only)'; runs = $runs }
        $file = Join-Path $raw 'sql-metrics.json'
        [IO.File]::WriteAllText($file, (ConvertTo-Json -Depth 8 $doc), (New-Object Text.UTF8Encoding $false))
        Write-Host "written $file"
    }
    'render' {
        Invoke-Tool 'video04.py' @('render', '--raw', $raw, '--before-raw', $beforeRaw, '--name', $Name, '--before-name', $BeforeName, '--out', $Output)
    }
}
