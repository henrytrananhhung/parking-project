<#
.SYNOPSIS
    Video 03 (1,500 requests/s spike + Cloud Monitoring + data integrity): capture the real run step by step, then render.

.DESCRIPTION
    Wraps EXISTING commands only: run-load-test.ps1 preflight, vm-spike-test.ps1 run, vm-load-test.ps1 verify, and the
    custom Cloud Monitoring dashboard (infra/gcp/monitoring). Steps, in order (see recording-guide.md for the session
    preparation and approvals):

      login           local+GCP : one-time Google sign-in in the recorder's own Chrome profile (.work\chrome-gcp)
      preflight       GCP read  : run-load-test.ps1 preflight (Cloud Run CPU, memory, min/max, concurrency, CPU throttling)
      console-before  GCP read  : the dashboard for the last hour: instances running before the test
      spike           GCP COST  : vm-spike-test.ps1 run NAME (1,500/s for 180 s from the VM; then collect)
      console-after   GCP read  : the dashboard for the run's time range and revision. Waits until 6 minutes after the
                                  run ended, so Cloud Monitoring has the points (1-minute alignment)
      verify          GCP read  : vm-load-test.ps1 verify (read-only audit; console only, NAME.audit.txt untouched)
      evidence        local     : copies infra/load-test/vm-gcp/results/spike/NAME.* into raw/NAME/results/
      render          local     : builds 03-performance-demo.mp4 from raw/NAME/ (repeatable)

.EXAMPLE
    .\docs\presentation\demo\record-03-performance-demo.ps1 preflight
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [ValidateSet('login', 'preflight', 'console-before', 'spike', 'console-after', 'verify', 'evidence', 'render')]
    [string]$Step,
    [string]$Name = 'vm-spike-video03',
    [string]$Output,
    [int]$MonitoringDelayMinutes = 6
)

$ErrorActionPreference = 'Stop'
$demo = $PSScriptRoot
$repo = (Resolve-Path (Join-Path $demo '..\..\..')).Path
$python = Join-Path $demo '.work\venv\Scripts\python.exe'
$tools = Join-Path $demo 'tools'
$raw = Join-Path $demo "raw\$Name"
$results = Join-Path $repo 'infra\load-test\vm-gcp\results\spike'
if (-not $Output) { $Output = Join-Path $demo '03-performance-demo.mp4' }
if (-not (Test-Path $python)) { throw 'Recorder venv missing: run .\docs\presentation\demo\record-01-functional-demo.ps1 once, or see recording-guide.md.' }
New-Item -ItemType Directory -Force $raw | Out-Null

# Dashboard panels visited after the run (titles exactly as in infra/gcp/monitoring/parking-dashboard.json).
$panels = @(
    @{ title = 'Requests/s by response class'; mark = 'requests'; hold = 5 },
    @{ title = 'Server latency p95 / p99 (all endpoints merged)'; mark = 'latency'; hold = 5 },
    @{ title = 'Instances (active + idle, most in the minute)'; mark = 'instances'; hold = 6 },
    @{ title = 'Concurrent requests per instance (p50 / p99 across instances)'; mark = 'concurrency'; hold = 4.5 },
    @{ title = 'CPU utilization (p50 / p99 across instances)'; mark = 'cpu'; hold = 4 },
    @{ title = 'Memory utilization (p99 across instances)'; mark = 'memory'; hold = 3.5 },
    @{ title = 'Cloud SQL connections (server processes, most in the minute)'; mark = 'sql'; hold = 4.5 },
    @{ title = 'Cloud SQL CPU utilization (most in the minute)'; mark = 'sqlcpu'; hold = 3.5 },
    @{ title = 'Redis CPU (cores used = CPU seconds per second)'; mark = 'redis'; hold = 4 },
    @{ title = 'Redis connected clients (most in the minute)'; mark = 'note'; hold = 5 }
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
    if (-not (Test-Path $envFile)) { throw "$envFile not found: run the spike step first." }
    $line = Get-Content $envFile | Where-Object { $_ -like "$Key=*" } | Select-Object -First 1
    if (-not $line) { throw "$Key not found in $envFile" }
    return $line.Substring($Key.Length + 1)
}

switch ($Step) {
    'login' {
        Invoke-Tool 'live_capture.py' @('console-login')
    }
    'preflight' {
        Invoke-Tool 'capture_run.py' @('--out', $raw, '--step', 'preflight', '--', 'infra/load-test/gcp/run-load-test.ps1', 'preflight')
    }
    'console-before' {
        $end = [DateTime]::UtcNow
        $plan = Write-Plan 'console-before' @(@{ title = 'Instances (active + idle, most in the minute)'; mark = 'instances'; hold = 6 })
        Invoke-Tool 'live_capture.py' @('console', '--out', $raw, '--label', 'console-before',
            '--start', $end.AddMinutes(-60).ToString('yyyy-MM-ddTHH:mm:00Z'), '--end', $end.ToString('yyyy-MM-ddTHH:mm:00Z'),
            '--plan-file', $plan)
    }
    'spike' {
        Invoke-Tool 'capture_run.py' @('--out', $raw, '--step', 'spike', '--', 'infra/load-test/vm-gcp/vm-spike-test.ps1', 'run', $Name)
    }
    'console-after' {
        $started = [DateTime]::Parse((Get-EnvLine 'run_started'), [Globalization.CultureInfo]::InvariantCulture, 'AdjustToUniversal')
        $ended = [DateTime]::Parse((Get-EnvLine 'run_ended'), [Globalization.CultureInfo]::InvariantCulture, 'AdjustToUniversal')
        $revision = ((Get-EnvLine 'cloud_run') -split ' ')[0] -replace '^revision=', ''
        $readyAt = $ended.AddMinutes($MonitoringDelayMinutes)
        $wait = ($readyAt - [DateTime]::UtcNow).TotalSeconds
        if ($wait -gt 0) { Write-Host "Waiting $([int]$wait) s for Cloud Monitoring (until $MonitoringDelayMinutes min after the run ended)..."; Start-Sleep -Seconds ([int]$wait) }
        Invoke-Tool 'live_capture.py' @('console', '--out', $raw, '--label', 'console-after', '--revision', $revision,
            '--start', $started.AddMinutes(-5).ToString('yyyy-MM-ddTHH:mm:00Z'),
            '--end', $ended.AddMinutes(5).ToString('yyyy-MM-ddTHH:mm:00Z'), '--plan-file', (Write-Plan 'console-after' $panels))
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
