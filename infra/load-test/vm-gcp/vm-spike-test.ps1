<#
  The spike test: RATE requests/s (1,500) for DURATION (180 s) from the first second, with k6 on the load-generator VM,
  no warm-up, no connection initialization and no ramp-up (vm-gcp/spike-load.js, run on the VM by vm-gcp/run-spike.sh).
  A separate test next to vm-load-test.ps1's sustained test and race, which stay unchanged. Windows PowerShell 5.1 or
  later. README.md, "The two VM tests". Results: infra/load-test/vm-gcp/results/$(Split-Path $ResultsDir -Leaf)/.

  Usage, from the repository root (.\infra\load-test\vm-gcp\vm-spike-test.ps1 ACTION ...):
    Test:  reset -MinInstances 3      vm-load-test.ps1 reset: empty lot, 3 ready instances (before every run)
           run NAME [-Rate 1500] [-Duration 180s] [-Vus 4000] [-OpenSeconds 10] [-ExpectMinInstances 3]
                                      checks (VM, lot, minimum instances, instances ready), uploads, starts k6 detached
                                      on the VM, follows it, then collect
           run-prepared NAME [the run options] [-PrepareSeconds 20] [-PrepareRate 200] [-PrepareVus 50]
                                      the same, with a read-only preparation first (50% GET /api/spaces, 50% GET
                                      /api/wallet) in its own k6 process; the measured run then opens new connections.
                                      Results: results/prepared-spike/ (report section P: preparation, not measured)
           attach [NAME]              follow a running spike again (after Ctrl+C or a lost connection), then collect
           collect [NAME]             download, database audit, Cloud Monitoring, report: each step on its own; a step
                                      that cannot complete is recorded (NAME.issues.txt, report section J), never fatal
           report NAME | monitor NAME | verify [NAME]
           abort [NAME] | status
    VM and session (vm-load-test.ps1's own actions, unchanged): create, start, stop, delete, resize, cleanup

  The report shows numbers only: no PASS/FAIL, no load-generator classification. Throughput: completed requests within
  the configured window / its configured duration; opening: completed in the first OPEN_SECONDS / OPEN_SECONDS.

  Reused (read only): vm-load-test.ps1 (its settings and functions, taken from its syntax tree without its parameter
  checks and action switch; it loads gcp/run-load-test.ps1 and gcp/observe.ps1 the same way) and, through it, the VM
  helper, upload, attach, lot check, instance wait, database audit and Cloud Monitoring. Replaced for spike runs only:
  Invoke-Collect, which Start-VmK6 and attach call.
#>
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [ValidateSet('create', 'start', 'stop', 'delete', 'resize', 'status', 'reset', 'run', 'run-prepared', 'attach', 'collect', 'abort', 'report', 'monitor', 'verify', 'cleanup')]
    [string]$Action,
    [Parameter(Position = 1)][string]$Name = '',
    [ValidateRange(1, 100000)][int]$Rate = 1500,
    [string]$Duration = '180s',
    [ValidateRange(1, 10000)][int]$Vus = 4000,   # pre-allocated = maximum VUs
    [ValidateRange(1, 3600)][int]$OpenSeconds = 10,
    [ValidateRange(1, 600)][int]$PrepareSeconds = 20,   # run-prepared only
    [ValidateRange(1, 5000)][int]$PrepareRate = 200,
    [ValidateRange(1, 2000)][int]$PrepareVus = 50,
    [ValidateRange(1, 1000)][int]$ExpectMinInstances = 3,
    [string]$MinInstances = '',                  # reset: handed to vm-load-test.ps1 reset
    [ValidateSet('n2-standard-4', 'n2-standard-8')][string]$MachineType = 'n2-standard-4',   # create, resize
    [switch]$Force,
    [string]$VmName = 'lt-k6',
    [string]$Zone = 'asia-southeast1-c',
    [string]$ProjectId = 'parking-project-demo-2026',
    [string]$Region = 'asia-southeast1'
)
$ErrorActionPreference = 'Stop'

# ---------------------------------------------------------------------------------------------------------------
# Reuse: vm-load-test.ps1's top-level statements up to its last function (settings, the gcp reuse, the functions),
# without its own $VmDir (set here) and without what follows (its parameter checks and action switch).
# ---------------------------------------------------------------------------------------------------------------
$VmDir = $PSScriptRoot
$VmScript = Join-Path $VmDir 'vm-load-test.ps1'
$vmTokens = $null; $vmErrors = $null
$vmAst = [System.Management.Automation.Language.Parser]::ParseFile($VmScript, [ref]$vmTokens, [ref]$vmErrors)
if ($vmErrors.Count -gt 0) { throw "Cannot parse $VmScript`: $($vmErrors[0].Message)" }
$vmStatements = @($vmAst.EndBlock.Statements)
$lastFunction = -1
for ($i = 0; $i -lt $vmStatements.Count; $i++) {
    if ($vmStatements[$i] -is [System.Management.Automation.Language.FunctionDefinitionAst]) { $lastFunction = $i }
}
if ($lastFunction -lt 0) { throw "$VmScript defines no functions: vm-spike-test.ps1 needs an update." }
$vmCode = for ($i = 0; $i -le $lastFunction; $i++) {
    $s = $vmStatements[$i]
    if ($s -is [System.Management.Automation.Language.AssignmentStatementAst] -and $s.Left.Extent.Text -in @('$VmDir', '$ErrorActionPreference')) { continue }
    $s.Extent.Text
}
. ([ScriptBlock]::Create($vmCode -join "`n"))

# This test's own folders and command; everything else as vm-load-test.ps1 (same VM, same .session lock).
$SpikeResultsDir = Join-Path (Join-Path $VmDir 'results') 'spike'
$PreparedResultsDir = Join-Path (Join-Path $VmDir 'results') 'prepared-spike'
$ResultsDir = $SpikeResultsDir
$Cmd = '.\infra\load-test\vm-gcp\vm-spike-test.ps1'
$Endpoints = @('reserve', 'spaces', 'deposit')
$GraceSeconds = 35   # k6 gracefulStop (shared loadOptions): completions end at most this long after the window
$missingFunctions = @('Assert-VmRunReady', 'Start-VmK6', 'Invoke-Attach', 'Resolve-RunName', 'Get-RemoteStatus', 'Test-Busy',
    'Copy-FromVm', 'Invoke-VmHelper', 'Assert-VmRunning', 'Get-GeneratorInfo', 'Get-ActiveRun', 'ConvertFrom-UtcText',
    'Invoke-Status', 'Invoke-Abort', 'Get-InstanceSettings', 'Get-ServingRevision', 'Get-GcloudJson', 'ConvertTo-UtcTime',
    'Wait-RevisionInstances', 'Format-Minute', 'Get-GitRevision', 'Get-SqlSummary', 'Get-RedisSummary', 'Invoke-Verify',
    'Invoke-Monitor', 'Get-StagesOfRun', 'Read-K6ApiSamples', 'Get-K6Value', 'ConvertTo-K6TimeSeries', 'Read-GeneratorSamples',
    'Get-GeneratorSummary', 'Get-EnvValue', 'ConvertTo-Seconds', 'Get-K6LogFile') |
    Where-Object { -not (Get-Command $_ -CommandType Function -ErrorAction SilentlyContinue) }
if ($missingFunctions) { throw "vm-load-test.ps1 or gcp/run-load-test.ps1 no longer defines $($missingFunctions -join ', '): vm-spike-test.ps1 reuses them and needs an update." }

# ---------------------------------------------------------------------------------------------------------------
# vm-load-test.ps1's own actions (VM, reset, cleanup)
# ---------------------------------------------------------------------------------------------------------------

function Invoke-VmTool([string[]]$ToolArgs) {
    # vm-load-test.ps1 ACTION, unchanged, as a child process of the same PowerShell on this console (its prompts and
    # output go straight to the console). Returns its exit code.
    $shell = (Get-Process -Id $PID).Path
    $common = @('-VmName', $VmName, '-Zone', $Zone, '-ProjectId', $ProjectId, '-Region', $Region)
    $p = Start-Process -FilePath $shell -ArgumentList (@('-NoProfile', '-File', "`"$VmScript`"") + $ToolArgs + $common) -NoNewWindow -PassThru
    $null = $p.Handle   # Windows PowerShell 5.1: keeps ExitCode readable once the process has ended
    $p.WaitForExit()
    return $p.ExitCode
}

function Use-ResultsDirOf([string]$RunName) {
    # attach, collect, report, monitor, verify: the folder that holds the run (prepared-spike/ or spike/); without a
    # NAME, the active run's kind.
    if ($RunName) {
        if (Test-Path -LiteralPath (Join-Path $PreparedResultsDir "$RunName.env.txt")) { $script:ResultsDir = $PreparedResultsDir }
        return
    }
    $active = Get-ActiveRun
    if ($active -and "$($active.test)" -eq 'prepared-spike') { $script:ResultsDir = $PreparedResultsDir }
}

# ---------------------------------------------------------------------------------------------------------------
# run
# ---------------------------------------------------------------------------------------------------------------

function Invoke-SpikeRun([switch]$Prepared) {
    # Prerequisites (each one stops the run before anything is sent): the guards of vm-load-test.ps1 run (new NAME, no
    # active run, seeded users, VM idle with the k6 image, an empty lot), the minimum instances, and the instances
    # ready according to Cloud Monitoring. Then the upload, k6 detached on the VM, attach and collect.
    # -Prepared (run-prepared): results in prepared-spike/, a quiet console (the lot check and instance wait print one
    # line), and the runner's read-only preparation before the measured run (PREPARE_* variables).
    $null = ConvertTo-Seconds $Duration
    if ($Prepared) { $script:ResultsDir = $PreparedResultsDir }
    # Its lot check sends GET /api/spaces from this machine.
    $ready = if ($Prepared) { Assert-VmRunReady 'run-prepared' 6>$null } else { Assert-VmRunReady 'run' }
    $lotCheckAt = (Get-Date).ToUniversalTime()
    $svc = $ready.Svc
    $plan = Get-InstanceSettings $svc
    if ($plan.Required -ne $ExpectMinInstances) {
        throw "Cloud Run keeps $($plan.Required) minimum instances (service $($plan.Current)$(if ($plan.RevisionMin -gt 0) { ", revision $($plan.RevisionMin)" })), not $ExpectMinInstances`: $Cmd reset -MinInstances $ExpectMinInstances"
    }
    $revision = Get-ServingRevision $svc
    $meta = (Get-GcloudJson run revisions describe $revision --region $Region).metadata
    $notBefore = if ($meta -and $meta.creationTimestamp) { ConvertTo-UtcTime $meta.creationTimestamp } else { (Get-Date).ToUniversalTime().AddSeconds(-$InstanceSampleMaxAge) }
    $wait = if ($Prepared) { Wait-RevisionInstances $revision $ExpectMinInstances $notBefore 6>$null } else { Wait-RevisionInstances $revision $ExpectMinInstances $notBefore }
    if (-not $wait.Reached) {
        $why = if ($wait.Error) { $wait.Error.TrimEnd('.') } else { "no Cloud Monitoring minute showed $ExpectMinInstances instances within $InstanceWaitSeconds s (last seen: $(if ($null -ne $wait.Count) { $wait.Count } else { 'none' }))" }
        throw "$ExpectMinInstances ready instances not confirmed ($why). Nothing was sent. $Cmd reset -MinInstances $ExpectMinInstances, then run again."
    }
    if ($Prepared) { Write-Host "== Cloud Run instances ready: $($wait.Count)/$ExpectMinInstances" }
    $out = Join-Path $ResultsDir $Name
    $seeded = $ready.Seeded
    $lines = @(
        'target=gcp', 'script=spike-load.js', "name=$Name", "started=$((Get-Date).ToUniversalTime().ToString('o'))",
        "git=$(Get-GitRevision)", 'k6=on Compute Engine VM (version below, after the run)', "base_url=$($svc.Url)",
        "cloud_run=revision=$($svc.Revision) cpu=$($svc.Cpu) memory=$($svc.Memory) concurrency=$($svc.Concurrency) min=$($svc.Min) max=$($svc.Max) cpu_throttling=$($svc.CpuThrottle) pool=$($svc.Env['DB_POOL_SIZE']) permits=$($svc.Env['PARKING_CONCURRENCY_RESERVATIONPERMITS_PERMITS'])",
        "cloud_sql=$(Get-SqlSummary)", "redis=$(Get-RedisSummary)",
        "users=$($seeded.Count) batch=$($seeded.Tag) tokens_expire=$($seeded.ExpiresAt)",
        "var RATE=$Rate", "var DURATION=$Duration", "var PRE_VUS=$Vus", "var MAX_VUS=$Vus", "var OPEN_SECONDS=$OpenSeconds", 'var CONNECT_SECONDS=0')
    if ($Prepared) {
        $lines += @('test=prepared-spike',
            "var PREPARE_SECONDS=$PrepareSeconds", "var PREPARE_RATE=$PrepareRate", "var PREPARE_VUS=$PrepareVus",
            'prepare=read-only: 50% GET /api/spaces, 50% GET /api/wallet; seeded load-test users; a separate k6 process, ended before the measured run',
            'load_shape=constant-arrival-rate from the first second of the measured run (new connections), after the preparation; no ramp-up')
    } else {
        $lines += 'load_shape=constant-arrival-rate from the first second; no warm-up, no connection initialization, no ramp-up'
    }
    $lines += @(
        "instances_ready=$($wait.Count) of $ExpectMinInstances required, revision $revision, Cloud Monitoring minute ending $($wait.End.ToString('yyyy-MM-ddTHH:mm:ssZ'))",
        "lot_check_at=$($lotCheckAt.ToString('o'))",
        "load_generator=$($ready.Generator)")
    $lines | Out-File -FilePath "$out.env.txt" -Encoding utf8

    $vars = @("RATE=$Rate", "DURATION=$Duration", "PRE_VUS=$Vus", "MAX_VUS=$Vus", "OPEN_SECONDS=$OpenSeconds", "BASE_URL=$($svc.Url)")
    if ($Prepared) {
        $vars += @("PREPARE_SECONDS=$PrepareSeconds", "PREPARE_RATE=$PrepareRate", "PREPARE_VUS=$PrepareVus")
    } else {
        Write-Host "== Spike test: $Name on $($svc.Url)"
        Write-Host ('   {0:N0} requests/s for {1} from the first second, no warm-up; {2} VUs; Cloud Run {3} (min {4}, max {5}, {6} instances ready); k6 on {7} ({8}, {9} vCPUs)' -f
            $Rate, $Duration, $Vus, $svc.Revision, $svc.Min, $svc.Max, $wait.Count, $VmName, $ready.Vm.Machine, $ready.Status.cpus)
    }
    Start-VmK6 $ready @('vm-gcp/spike-load.js', 'shared/sustained-load-workload.js') (Join-Path $VmDir 'run-spike.sh') $vars `
        @{ rate = $Rate; duration = $Duration; vus = $Vus; test = $(if ($Prepared) { 'prepared-spike' } else { 'spike' }) }
}

# ---------------------------------------------------------------------------------------------------------------
# collect: each step on its own
# ---------------------------------------------------------------------------------------------------------------

function Set-SpikeIssue([string]$Out, [string]$Key, [string]$Message) {
    # NAME.issues.txt: one line per collection step that did not complete ("key: reason"); an empty message removes the
    # step's line (it completed on a later collect).
    $file = "$Out.issues.txt"
    $lines = @()
    if (Test-Path -LiteralPath $file) { $lines = @(Get-Content -LiteralPath $file | Where-Object { $_ -and -not $_.StartsWith("${Key}: ") }) }
    if ($Message) {
        $lines += "${Key}: $Message"
        Write-Host "  not complete: $Message" -ForegroundColor Yellow
    }
    if ($lines.Count -gt 0) { $lines | Out-File -LiteralPath $file -Encoding utf8 }
    elseif (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force }
}

function Save-SpikeResults([string]$RunName) {
    # Downloads every result file the run left on the VM (once), appends the run's times and k6's exit code to env.txt
    # and deletes the run folder there. Without window.txt (the container stopped before run-spike.sh finished) the
    # other files are still kept; the container's own times stand in. Stops only when nothing can be downloaded.
    $out = Join-Path $ResultsDir $RunName
    $gen = Get-GeneratorInfo $out
    $null = Assert-VmRunning
    $st = Get-RemoteStatus
    if (Test-Busy $st) { throw "k6 is still running on ${VmName}: $Cmd attach $RunName" }
    if (" $($st.runs) " -notlike "* $RunName *") { throw "$VmName holds no results of $RunName (aborted, or the VM was recreated)." }
    $download = Join-Path $SessionDir "download-$RunName"
    if (Test-Path -LiteralPath $download) { Remove-Item -LiteralPath $download -Recurse -Force }
    New-Item -ItemType Directory -Force $download | Out-Null
    try {
        Write-Host "== Downloading the results of $RunName from $VmName"
        Copy-FromVm "lt/$RunName/results" $download
        $pattern = "^$([regex]::Escape($RunName))\.(json|k6\.log|generator\.csv|k6api\.ndjson|dashboard\.html|window\.txt|prepare\.json|prepare\.k6\.log)$"
        $files = @(Get-ChildItem -LiteralPath $download -Recurse -File | Where-Object { $_.Name -match $pattern })
        $windowFile = $files | Where-Object { $_.Name -eq "$RunName.window.txt" } | Select-Object -First 1
        foreach ($f in $files) { if ($f.Name -ne "$RunName.window.txt") { Copy-Item -LiteralPath $f.FullName -Destination (Join-Path $ResultsDir $f.Name) -Force } }
        $w = @{}
        if ($windowFile) {
            foreach ($line in Get-Content -LiteralPath $windowFile.FullName) { $i = $line.IndexOf('='); if ($i -gt 0) { $w[$line.Substring(0, $i)] = $line.Substring($i + 1) } }
            Set-SpikeIssue $out 'download' ''
        } else {
            Set-SpikeIssue $out 'download' "run-spike.sh wrote no $RunName.window.txt (the k6 container stopped before the runner finished): k6's exit code is unknown; the run times are the container's; $(@($files).Count) result files kept"
        }
        $code = if ("$($w['k6_exit_code'])" -match '^\d+$') { [int]$w['k6_exit_code'] } else { -1 }
        $started = if ($w['run_started']) { $w['run_started'] } else { $t = ConvertFrom-UtcText $st.started_at; if ($t) { $t.ToString('yyyy-MM-ddTHH:mm:ssZ') } else { '' } }
        $ended = if ($w['run_ended']) { $w['run_ended'] } else { $t = ConvertFrom-UtcText $st.finished_at; if ($t) { $t.ToString('yyyy-MM-ddTHH:mm:ssZ') } else { (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') } }
        $runLines = @("run_started=$started", "run_ended=$ended", "k6_exit_code=$code", "sample_clock=$($w['sample_clock'])",
            "k6=$($w['k6_version']) on $(if ($gen) { $gen.Label } else { "Compute Engine VM $VmName" })")
        # run-prepared: the preparation's times (unix ms) and exit code, and when the measured k6 process started.
        foreach ($k in 'prepare_started_ms', 'prepare_ended_ms', 'prepare_exit_code', 'measured_k6_started_ms') { if ($w.ContainsKey($k)) { $runLines += "$k=$($w[$k])" } }
        $runLines | Out-File -FilePath "$out.env.txt" -Encoding utf8 -Append
        Set-Content -LiteralPath $LastEndFile -Value $ended -Encoding ascii
    } finally {
        Remove-Item -LiteralPath $download -Recurse -Force -ErrorAction SilentlyContinue
    }
    $f = Invoke-VmHelper @('finish', $RunName)
    if ($f.Code -eq 0) { Write-Host "  deleted ~/lt/$RunName and the k6 container on $VmName" }
    else { Write-Host "  could NOT delete ~/lt/$RunName on $VmName ($((@($f.Lines) + @($f.Errors)) -join ' | ')): $Cmd cleanup, or delete the VM" -ForegroundColor Yellow }
}

function Invoke-Collect([string]$RunName) {
    # Spike runs (replaces vm-load-test.ps1's Invoke-Collect here, so Start-VmK6 and attach end in it): the download
    # (once), then the database audit, Cloud Monitoring and the report, each on its own. A step that cannot complete
    # is recorded with its reason; the others and the report still run. Safe to repeat: finished steps are skipped.
    $script:Name = $RunName
    $out = Join-Path $ResultsDir $RunName
    if (-not (Test-Path "$out.env.txt")) { throw "vm-gcp/results/$(Split-Path $ResultsDir -Leaf)/$RunName.env.txt not found: spike runs are started with $Cmd run." }
    if ((Get-EnvValue "$out.env.txt" 'script') -ne 'spike-load.js') { throw "vm-gcp/results/$(Split-Path $ResultsDir -Leaf)/$RunName is not a spike run." }
    New-Item -ItemType Directory -Force $SessionDir | Out-Null
    if ($null -eq (Get-EnvValue "$out.env.txt" 'k6_exit_code')) { Save-SpikeResults $RunName }
    else { Write-Host "== $RunName is already downloaded: finishing the remaining steps" }

    # Database audit, on the lot as the run left it: the run stays active (reset refuses) until the audit exists.
    if (-not (Test-Path "$out.audit.txt")) {
        try { Invoke-Verify "$out.audit.txt" -Quiet; Set-SpikeIssue $out 'audit' '' }
        catch { Set-SpikeIssue $out 'audit' "database audit not collected: $($_.Exception.Message)" }
    }
    $active = Get-ActiveRun
    if ($active -and $active.name -eq $RunName) {
        if (Test-Path "$out.audit.txt") { Remove-Item -LiteralPath $ActiveFile -Force }
        else { Write-Host "  $RunName stays the active run until its audit exists (a reset now would remove its reservations first): $Cmd collect $RunName" -ForegroundColor Yellow }
    }

    # Cloud Monitoring (instances, CPU, concurrency, latency, Cloud SQL, Redis per minute), once it has the run; again on
    # a later collect while it is incomplete (failed queries or no data points: recorded, not fatal).
    $monitoringOpen = (Test-Path -LiteralPath "$out.issues.txt") -and (@(Get-Content -LiteralPath "$out.issues.txt") -match '^monitoring: ').Count -gt 0
    if (-not (Test-Path "$out.monitoring.csv") -or $monitoringOpen) {
        try {
            $log = Get-K6LogFile $out
            if (-not ((Test-Path -LiteralPath $log) -and ([string](Get-Content -LiteralPath $log -Raw)) -match 'window-start=')) {
                throw 'k6 logged no window-start (its scenario did not start), so there is no window to read'
            }
            $ended = ConvertFrom-UtcText (Get-EnvValue "$out.env.txt" 'run_ended')
            if (-not $ended) { $ended = (Get-Date).ToUniversalTime() }
            $wait = [int]($ended.AddSeconds($MonitoringDelaySeconds) - (Get-Date).ToUniversalTime()).TotalSeconds
            if ($wait -gt 0) {
                Write-Host "== Waiting $wait s for Cloud Monitoring to ingest the run (Ctrl+C is safe: $Cmd collect $RunName finishes later)"
                Start-Sleep -Seconds $wait
            }
            Invoke-Monitor -Quiet
            # Invoke-Monitor keeps going when a query fails: it lists "query error: KEY: reason" in monitoring.txt.
            $failed = @(Get-Content -LiteralPath "$out.monitoring.txt" | Where-Object { $_ -match '^\s*query error: ' } | ForEach-Object { $_.Trim() -replace '^query error: ', '' })
            $points = if (Test-Path -LiteralPath "$out.monitoring.csv") { @(Import-Csv -LiteralPath "$out.monitoring.csv").Count } else { 0 }
            if ($failed.Count -gt 0) {
                Set-SpikeIssue $out 'monitoring' ("Cloud Monitoring incomplete: {0} queries failed (first: {1}); {2} data points kept" -f $failed.Count, $failed[0], $points)
            } elseif ($points -eq 0) {
                Set-SpikeIssue $out 'monitoring' 'Cloud Monitoring returned no data points for the run (ingestion delay?)'
            } else { Set-SpikeIssue $out 'monitoring' '' }
        } catch {
            Set-SpikeIssue $out 'monitoring' "Cloud Monitoring not collected: $($_.Exception.Message)"
        }
    }
    Write-SpikeReport $RunName
    $again = if ((Get-EnvValue "$out.env.txt" 'test') -eq 'prepared-spike') { 'run-prepared' } else { 'run' }
    Write-Host "== Next spike: $Cmd reset -MinInstances $ExpectMinInstances, then $Cmd $again <new NAME>. End of session: $Cmd cleanup, then $Cmd stop"
}

# ---------------------------------------------------------------------------------------------------------------
# Report: numbers only
# ---------------------------------------------------------------------------------------------------------------

function Get-K6LogSummary([string]$Text) {
    # k6's error and warning lines grouped by message (URLs folded), most frequent first.
    $groups = @{}
    $errors = 0; $warnings = 0
    foreach ($line in ($Text -split "`r?`n")) {
        if ($line -notmatch 'level=(error|fatal|warning)') { continue }
        $level = $Matches[1]
        if ($level -eq 'warning') { $warnings++ } else { $errors++ }
        $msg = if ($line -match 'msg="((?:[^"\\]|\\.)*)"') { $Matches[1] } else { $line }
        if ($line -match 'error="((?:[^"\\]|\\.)*)"') { $msg += ": $($Matches[1])" }
        $msg = ($msg -split '\\n')[0]   # first line only (stack traces follow as \n\tat ...)
        $key = "$level $($msg -replace 'https?://[^\s\\"]+', '<url>')"
        if ($key.Length -gt 160) { $key = $key.Substring(0, 160) + '...' }
        $groups[$key] = 1 + $(if ($groups.ContainsKey($key)) { $groups[$key] } else { 0 })
    }
    $top = @($groups.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 6)
    return [pscustomobject]@{ Errors = $errors; Warnings = $warnings; Top = $top }
}

function Get-PreparationLines([string]$Out, $Ws, $IssueText) {
    # Report section P (run-prepared): the preparation as recorded (NAME.prepare.json, NAME.prepare.k6.log, env.txt),
    # never mixed with the measured figures. Facts only; "incomplete" lists what did not happen as configured.
    $leaf = Split-Path $Out -Leaf
    $envv = { param($k) "$(Get-EnvValue "$Out.env.txt" $k)" }
    $kv = { param($k, $v) '  {0,-30}: {1}' -f $k, $v }
    $tz = [TimeZoneInfo]::Local
    $local = { param($ms) [TimeZoneInfo]::ConvertTimeFromUtc([DateTimeOffset]::FromUnixTimeMilliseconds([long]$ms).UtcDateTime, $tz).ToString('HH:mm:ss.fff') }
    $seconds = [int](& $envv 'var PREPARE_SECONDS'); $rate = [int](& $envv 'var PREPARE_RATE'); $vus = & $envv 'var PREPARE_VUS'
    $msOf = { param($k) $v = & $envv $k; if ($v -match '^\d+$') { [long]$v } else { $null } }
    $pStart = & $msOf 'prepare_started_ms'; $pEnd = & $msOf 'prepare_ended_ms'; $mStart = & $msOf 'measured_k6_started_ms'
    $pCode = & $envv 'prepare_exit_code'
    $m = $null
    if (Test-Path -LiteralPath "$Out.prepare.json") { try { $m = (Get-Content -LiteralPath "$Out.prepare.json" -Raw | ConvertFrom-Json).metrics } catch { } }
    $val = { param($key, $f = 'count') if ($null -eq $m) { return $null }; $v = $m.$key; if ($null -eq $v -or $null -eq $v.$f) { return $null }; return [double]$v.$f }
    $z = { param($v) if ($null -eq $v) { 0.0 } else { $v } }
    $n0 = { param($v) if ($null -eq $v) { 'n/a' } else { '{0:N0}' -f $v } }
    $lines = @("P. Preparation (not measured: its own k6 process and summary, $leaf.prepare.json; ended before the measured run)")
    $lines += & $kv 'Settings' ('{0} s at {1:N0} requests/s, {2} VUs; 50% GET /api/spaces, 50% GET /api/wallet; seeded load-test users' -f $seconds, $rate, $vus)

    # What did not happen as configured (facts, for the reader to weigh).
    $scheduled = $seconds * $rate
    $sent = & $val 'iterations'; $dropped = & $val 'dropped_iterations'
    $non2xx = 0.0
    foreach ($name in 'prepare-spaces', 'prepare-wallet') { foreach ($cls in '3xx', '4xx', '5xx', 'none') { $non2xx += & $z (& $val "prepare_responses{name:$name,class:$cls}") } }
    $gaps = @()
    if (-not (Test-Path -LiteralPath "$Out.prepare.json")) { $gaps += "no $leaf.prepare.json (k6 wrote no summary)" }
    if ($pCode -ne '0') { $gaps += "k6 exit code $(if ($pCode) { $pCode } else { 'unknown' })" }
    if ($null -ne $sent -and $sent -lt $scheduled) { $gaps += ('{0:N0} of {1:N0} scheduled requests not sent ({2:N0} dropped by k6)' -f ($scheduled - $sent), $scheduled, (& $z $dropped)) }
    if ($non2xx -gt 0) { $gaps += ('{0:N0} answers other than 2xx or without a response' -f $non2xx) }
    $lines += & $kv 'Status' $(if ($gaps.Count -eq 0) { 'complete (every scheduled request sent and answered 2xx)' } else { "incomplete: $($gaps -join '; ') (the measured run went ahead)" })

    $lines += & $kv 'Started - ended' $(if ($pStart -and $pEnd) { '{0} - {1} (k6 process: {2:N3} s, incl. its start-up and setup)' -f (& $local $pStart), (& $local $pEnd), (($pEnd - $pStart) / 1000) } else { 'n/a' })
    if ($pEnd -and $Ws) {
        $text = '{0:N3} s from the end of the preparation to the measured scenario start' -f (($Ws - $pEnd) / 1000)
        if ($mStart) { $text += (' ({0:N3} s until the measured k6 process started, {1:N3} s of its start-up and setup)' -f (($mStart - $pEnd) / 1000), (($Ws - $mStart) / 1000)) }
        $lines += & $kv 'Gap to the measured window' $text
    } else { $lines += & $kv 'Gap to the measured window' 'n/a (a time is missing: section J)' }
    $lines += & $kv 'Requests' $(if ($m) { 'scheduled {0:N0}; sent {1}; dropped {2}; setup and teardown reads {3}' -f $scheduled, (& $n0 $sent), (& $n0 $dropped), (& $n0 (& $val 'http_reqs{name:setup}')) } else { 'n/a (no summary)' })
    if ($m) {
        $lines += ('  {0,-15} {1,8} {2,7} {3,5} {4,5} {5,5} {6,8} | ms {7,6} {8,6} {9,6} {10,6} {11,7}' -f 'endpoint', 'requests', '2xx', '3xx', '4xx', '5xx', 'no resp', 'avg', 'p50', 'p95', 'p99', 'max')
        foreach ($e in @(@('GET /api/spaces', 'prepare-spaces'), @('GET /api/wallet', 'prepare-wallet'))) {
            $d = "http_req_duration{name:$($e[1])}"
            $c = { param($cls) & $z (& $val "prepare_responses{name:$($e[1]),class:$cls}") }
            $lines += ('  {0,-15} {1,8:N0} {2,7:N0} {3,5:N0} {4,5:N0} {5,5:N0} {6,8:N0} |    {7,6:N0} {8,6:N0} {9,6:N0} {10,6:N0} {11,7:N0}' -f $e[0],
                (& $z (& $val "http_reqs{name:$($e[1])}")), (& $c '2xx'), (& $c '3xx'), (& $c '4xx'), (& $c '5xx'), (& $c 'none'),
                (& $z (& $val $d 'avg')), (& $z (& $val $d 'med')), (& $z (& $val $d 'p(95)')), (& $z (& $val $d 'p(99)')), (& $z (& $val $d 'max')))
        }
    }
    $log = if (Test-Path -LiteralPath "$Out.prepare.k6.log") { [string](Get-Content -LiteralPath "$Out.prepare.k6.log" -Raw) } else { '' }
    $before = if ($log -match 'seed batch [^:]+: \d+ users; (\S+): (\d+)/(\d+) spaces free') { "$($Matches[2])/$($Matches[3]) free ($($Matches[1]))" } else { 'not logged' }
    $after = if ($log -match 'after the run: (\d+)/(\d+) spaces reserved') { "$($Matches[1])/$($Matches[2]) reserved" } else { 'not logged' }
    $lines += & $kv 'Lot (preparation setup / teardown)' "before: $before; after: $after"
    if ($log) {
        $sum = Get-K6LogSummary $log
        $lines += & $kv 'k6 log' ('{0:N0} error lines, {1:N0} warning lines ({2}.prepare.k6.log)' -f $sum.Errors, $sum.Warnings, $leaf)
        foreach ($t in $sum.Top) { $lines += ('    {0,7:N0} x {1}' -f $t.Value, $t.Key) }
    } else { $lines += & $kv 'k6 log' "missing ($leaf.prepare.k6.log)" }

    # Instances: the readiness check before, then Cloud Monitoring's 1-minute points of the minutes the preparation and
    # the gap overlap (the most seen in each minute: not second-level).
    $lines += & $kv 'Cloud Run instances' "before the preparation: $(& $envv 'instances_ready')"
    $tested = if ("$(& $envv 'cloud_run')" -match 'revision=(\S+)') { $Matches[1] } else { '' }
    if ((Test-Path -LiteralPath "$Out.monitoring.csv") -and $pStart) {
        $toMs = if ($Ws) { $Ws } elseif ($pEnd) { $pEnd } else { $pStart }
        $pts = @(Import-Csv -LiteralPath "$Out.monitoring.csv" | Where-Object { $_.metric -eq 'run_instances' -and $_.revision -eq $tested })
        $minutes = $pts | Group-Object minute_end_utc | ForEach-Object {
            $end = [DateTimeOffset]::Parse($_.Name, [Globalization.CultureInfo]::InvariantCulture)
            $endMs = $end.ToUnixTimeMilliseconds()
            if ($endMs -gt $pStart -and $endMs - 60000 -lt $toMs) {
                $active = ($_.Group | Where-Object { $_.labels -eq 'state=active' } | ForEach-Object { [double]$_.value } | Measure-Object -Sum).Sum
                $idle = ($_.Group | Where-Object { $_.labels -eq 'state=idle' } | ForEach-Object { [double]$_.value } | Measure-Object -Sum).Sum
                [pscustomobject]@{ End = $end; Text = ('    minute {0}: {1:N0} ({2:N0} active / {3:N0} idle)' -f (Format-Minute $end.UtcDateTime), ($active + $idle), $active, $idle) }
            }
        } | Sort-Object End
        if (@($minutes).Count -gt 0) {
            $lines += '    during the preparation and the gap (Cloud Monitoring 1-minute points, the most seen in each minute; not second-level):'
            $lines += @($minutes | ForEach-Object { $_.Text })
        } else { $lines += '    during the preparation: no Cloud Monitoring point for those minutes' }
    } else {
        $why = if ($IssueText['monitoring']) { $IssueText['monitoring'] } else { 'no monitoring data yet' }
        $lines += "    during the preparation: not available ($why)"
    }
    $lines += & $kv 'Effects by design' 'GET /api/wallet: one SELECT in a read-only transaction, no Redis. GET /api/spaces: one Redis read of the'
    $lines += '                                  reservation cache, and when its stamp is older than 60 s one refresh (reload lock, SELECT, HMSET'
    $lines += '                                  + PEXPIREAT of the cache hash, values copied from PostgreSQL). No reservation, wallet, ledger,'
    $lines += '                                  space lock or reservation permit is changed; the database audit (section H) covers the run.'
    return $lines
}

function Write-SpikeReport([string]$RunName) {
    # NAME.report.txt (printed), NAME.per-second.csv (every second of the scenario clock) and NAME.timeseries.csv (the
    # 5-s samples, rates over the measured time between samples). Missing inputs are named, never fatal.
    $script:Name = $RunName
    $out = Join-Path $ResultsDir $RunName
    if (-not (Test-Path "$out.env.txt")) { throw "vm-gcp/results/$(Split-Path $ResultsDir -Leaf)/$RunName.env.txt not found." }
    $leaf = Split-Path $out -Leaf
    $envv = { param($k) "$(Get-EnvValue "$out.env.txt" $k)" }
    $field = { param($line, $k) if ($line -match "\b$k=(\S+)") { $Matches[1] } else { '?' } }
    $kv = { param($k, $v) '  {0,-30}: {1}' -f $k, $v }
    $n0 = { param($v) if ($null -eq $v) { 'n/a' } else { '{0:N0}' -f $v } }
    $n1 = { param($v) if ($null -eq $v) { 'n/a' } else { '{0:N1}' -f $v } }
    $tz = [TimeZoneInfo]::Local
    $localMs = { param($ms) [TimeZoneInfo]::ConvertTimeFromUtc([DateTimeOffset]::FromUnixTimeMilliseconds([long]$ms).UtcDateTime, $tz).ToString('HH:mm:ss.fff') }
    $offset = $tz.GetUtcOffset((Get-Date)); $utcLabel = 'UTC{0}{1:hh\:mm}' -f $(if ($offset -lt [TimeSpan]::Zero) { '-' } else { '+' }), $offset
    $rate = [int](& $envv 'var RATE'); $duration = ConvertTo-Seconds (& $envv 'var DURATION')
    $open = [int]$(if (& $envv 'var OPEN_SECONDS') { & $envv 'var OPEN_SECONDS' } else { 10 })
    $cloudRun = & $envv 'cloud_run'; $sql = & $envv 'cloud_sql'; $redis = & $envv 'redis'
    $notes = New-Object System.Collections.Generic.List[string]   # missing inputs for section J

    $m = $null
    if (Test-Path "$out.json") {
        try { $m = (Get-Content -LiteralPath "$out.json" -Raw | ConvertFrom-Json).metrics }
        catch { $notes.Add("$leaf.json unreadable ($($_.Exception.Message)): no k6 summary figures") }
    } else { $notes.Add("$leaf.json missing (k6 wrote no summary): no k6 summary figures") }
    $val = { param($key, $f = 'count') if ($null -eq $m) { return $null }; $v = $m.$key; if ($null -eq $v -or $null -eq $v.$f) { return $null }; return [double]$v.$f }
    $zero = { param($v) if ($null -eq $v) { 0.0 } else { $v } }
    $logFile = Get-K6LogFile $out
    $log = if (Test-Path -LiteralPath $logFile) { [string](Get-Content -LiteralPath $logFile -Raw) } else { $notes.Add("$leaf.k6.log missing"); '' }
    $ws = if ($log -match 'window-start=(\d+)') { [long]$Matches[1] } else { $null }
    if ($log -and -not $ws) { $notes.Add('k6 logged no window-start: its scenario did not start') }
    $setupAt = if ($log -match 'setup-check-at=(\d+)') { [long]$Matches[1] } else { $null }
    # Performance figures exist only when k6's scenario started; otherwise sections C-F say why (execution: section J).
    $measured = ($null -ne $m) -and ($null -ne $ws)
    $noData = if ($null -eq $m) { 'not available: no k6 summary (section J)' } elseif ($null -eq $ws) { 'not measured: the k6 scenario did not start (section J)' } else { '' }

    # Per second on the scenario clock (exact k6 counters).
    $rows = @()
    if ($measured) {
        $cumSent = 0.0; $cumDone = 0.0
        for ($s = 0; $s -le $duration + $GraceSeconds; $s++) {
            $sent = & $zero (& $val "sent_by_second{sec:$s}"); $done = & $zero (& $val "completed_by_second{sec:$s}")
            $failed = & $zero (& $val "http_req_failed{sent_sec:$s}" 'passes')
            $cumSent += $sent; $cumDone += $done
            $rows += [pscustomobject]@{ second = $s; period = $(if ($s -lt $duration) { 'window' } else { 'drain' })
                scheduled = $(if ($s -lt $duration) { $rate } else { 0 }); sent = $sent; completed = $done; in_flight_end = $cumSent - $cumDone
                failed_by_send_second = $failed; scheduled_minus_sent = $(if ($s -lt $duration) { $rate - $sent } else { 0 }) }
        }
        $lastUsed = @($rows | Where-Object { $_.sent -gt 0 -or $_.completed -gt 0 } | Select-Object -Last 1)
        $keep = [Math]::Max($duration - 1, $(if ($lastUsed) { $lastUsed[0].second } else { 0 }))
        $rows = @($rows | Where-Object { $_.second -le $keep })
        $rows | Export-Csv -LiteralPath "$out.per-second.csv" -NoTypeInformation -Encoding UTF8
    }

    $preparedRun = (& $envv 'test') -eq 'prepared-spike'
    $lines = @("PARKING SYSTEM - $(if ($preparedRun) { 'PREPARED ' })SPIKE TEST REPORT: $leaf", ('=' * 78))

    # A. Configuration
    $gen = Get-GeneratorInfo $out
    $lines += 'A. Test configuration'
    $lines += & $kv 'Environment' "GCP Cloud Run, $Region; load from k6 on $(if ($gen) { $gen.Label } else { 'a Compute Engine VM' })"
    $lines += & $kv 'Cloud Run revision' (& $field $cloudRun 'revision')
    $lines += & $kv 'Load' ('{0:N0} requests/s for {1} s from the first second (k6 constant-arrival-rate)' -f $rate, $duration)
    if ($preparedRun) {
        $lines += & $kv 'Preparation' ('{0} s of read-only requests at {1}/s in a separate k6 process before the measured run (section P); the measured run opens new connections; no ramp-up' -f (& $envv 'var PREPARE_SECONDS'), (& $envv 'var PREPARE_RATE'))
    } else {
        $lines += & $kv 'Warm-up' 'none: no HTTP warm-up, no connection pre-establishment, no ramp-up'
    }
    $lines += & $kv 'k6 VUs' ('{0} pre-allocated = maximum; each opens its connection with its first request' -f (& $envv 'var PRE_VUS'))
    $lines += & $kv 'Cloud Run instance' "$(& $field $cloudRun 'cpu') vCPU, $(& $field $cloudRun 'memory') memory, up to $(& $field $cloudRun 'concurrency') concurrent requests"
    $lines += & $kv 'Cloud Run instances' "min $(& $field $cloudRun 'min'), max $(& $field $cloudRun 'max'); ready before the start: $(& $envv 'instances_ready')"
    $lines += & $kv 'Cloud SQL' "$(& $field $sql 'tier'), $(& $field $sql 'flags')"
    $lines += & $kv 'Redis (Memorystore)' "$(& $field $redis 'tier') $(& $field $redis 'size'), $(& $field $redis 'version')"
    $lines += & $kv 'Workload' '70% reservations, 20% parking-space reads, 10% deposits; 80 parking spaces'
    $lines += ''

    # Steps of collect that did not complete (NAME.issues.txt: "key: reason"), for sections P, G, H and J.
    $issueText = @{}
    if (Test-Path -LiteralPath "$out.issues.txt") {
        foreach ($line in Get-Content -LiteralPath "$out.issues.txt") { $i = $line.IndexOf(': '); if ($i -gt 0) { $issueText[$line.Substring(0, $i)] = $line.Substring($i + 2) } }
    }
    if ($preparedRun) { $lines += @(Get-PreparationLines $out $ws $issueText); $lines += '' }

    # B. Timing
    $first = & $val 'send_offset_ms' 'min'; $last = & $val 'send_offset_ms' 'max'; $lastDone = & $val 'completion_offset_ms' 'max'
    $lines += "B. Timing (k6 scenario clock: 0 = k6's scenario start; local time $utcLabel)"
    $lines += & $kv 'Scenario start' $(if ($ws) { "$(& $localMs $ws) ($([DateTimeOffset]::FromUnixTimeMilliseconds($ws).UtcDateTime.ToString('yyyy-MM-ddTHH:mm:ss.fffZ')))" } else { 'not logged' })
    $lines += & $kv 'Measurement window' ('0 - {0} s (configured duration)' -f $duration)
    $lines += & $kv 'First request sent' $(if ($null -ne $first) { '+{0:N0} ms' -f $first } else { 'n/a' })
    $lines += & $kv 'Last request sent' $(if ($null -ne $last) { '+{0:N3} s' -f ($last / 1000) } else { 'n/a' })
    $lines += & $kv 'Actual sending duration' $(if ($null -ne $first -and $null -ne $last) { '{0:N3} s (first to last request sent)' -f (($last - $first) / 1000) } else { 'n/a' })
    $lines += & $kv 'Last request completed' $(if ($null -ne $lastDone) { '+{0:N3} s (drain after the window: {1:N3} s)' -f ($lastDone / 1000), [Math]::Max(0.0, $lastDone / 1000 - $duration) } else { 'n/a' })
    $lotAt = ConvertFrom-UtcText (& $envv 'lot_check_at')
    $setupReqs = & $val 'http_reqs{name:setup}'
    $lines += '  Requests outside the window:'
    $lotText = 'lot check from the operator''s machine, GET /api/spaces'
    if ($lotAt) {
        $lotText += " at $($lotAt.ToLocalTime().ToString('HH:mm:ss'))"
        if ($ws) { $lotText += (', {0:N0} s before the scenario start' -f (($ws - ([DateTimeOffset]$lotAt).ToUnixTimeMilliseconds()) / 1000)) }
    }
    $setupText = 'k6 setup, GET /api/spaces from k6''s setup VU on its own connection (not used by the load VUs)'
    if ($setupAt -and $ws) { $setupText += (', {0:N0} ms before the scenario start' -f ($ws - $setupAt)) }
    $outside = @($lotText)
    if ($preparedRun) { $outside += 'the preparation, in its own k6 process that ended before the measured one started (section P)' }
    $outside += @($setupText, "k6 teardown, GET /api/spaces after the scenario (k6 counted $(& $n0 $setupReqs) setup + teardown requests)")
    for ($i = 0; $i -lt $outside.Count; $i++) { $lines += "    $($i + 1). $($outside[$i])" }
    $lines += ''

    # C. Requests
    $sentAll = & $val 'started_iterations'; $dropped = & $val 'dropped_iterations'
    # Window = [0, DURATION) on the scenario clock, the same seconds as the per-second table and CSV; without them, the
    # shared workload's window tag (ended at or before DURATION).
    if ($rows.Count -gt 0) {
        $inWindow = [double](@($rows | Where-Object { $_.period -eq 'window' }) | Measure-Object completed -Sum).Sum
        $inDrain = [double](@($rows | Where-Object { $_.period -eq 'drain' }) | Measure-Object completed -Sum).Sum
    } else {
        $inWindow = & $val 'completed_requests{window:measure}'; $inDrain = & $val 'completed_requests{window:drain}'
    }
    $scheduled = $rate * $duration
    $lines += 'C. Requests'
    if ($noData) { $lines += "  $noData" }
    else {
        $lines += & $kv 'Scheduled' ('{0:N0} ({1:N0}/s x {2} s)' -f $scheduled, $rate, $duration)
        $lines += & $kv 'Sent' (& $n0 $sentAll)
        $lines += & $kv 'Dropped by k6 (no free VU)' (& $n0 $dropped)
        $rest = if ($null -ne $sentAll) { $scheduled - $sentAll - (& $zero $dropped) } else { $null }
        $lines += & $kv 'Scheduled - sent - dropped' $(if ($null -eq $rest) { 'n/a' } elseif ($rest -lt 0) { '{0:N0} (k6 started {1:N0} more than RATE x DURATION)' -f $rest, (-$rest) } else { '{0:N0} (neither sent nor dropped by k6)' -f $rest })
        $lines += & $kv 'Completed within the window' $(if ($null -ne $inWindow) { '{0:N0} (ended before {1} s)' -f $inWindow, $duration } else { 'n/a' })
        $lines += & $kv 'Completed during the drain' $(if ($null -ne $inDrain) { '{0:N0} (sent in the window, ended at {1} s or later)' -f $inDrain, $duration } else { 'n/a' })
        $lines += ('  {0,-10} {1,9} {2,9} {3,10} {4,9} {5,11} {6,9}' -f 'endpoint', 'sent', 'success', 'business', 'capacity', 'unexp. HTTP', 'no resp')
        foreach ($e in $Endpoints) {
            $fail = & $zero (& $val "failure{name:$e}"); $noResp = & $zero (& $val "failure{name:$e,kind:no_response}")
            $lines += ('  {0,-10} {1,9:N0} {2,9:N0} {3,10:N0} {4,9:N0} {5,11:N0} {6,9:N0}' -f $e, (& $zero (& $val "started_iterations{name:$e}")),
                (& $zero (& $val "success{name:$e}")), (& $zero (& $val "business{name:$e}")), (& $zero (& $val "capacity{name:$e}")), ($fail - $noResp), $noResp)
        }
        $lines += '  (success = 2xx; business = 409 with a business code, an expected answer; capacity = 503/429; no resp = timeout or network error)'
    }
    $lines += ''

    # D. Throughput
    $lines += 'D. Throughput (completed requests)'
    if ($m -and $rows.Count -gt 0) {
        $openSpan = [Math]::Min($open, $duration)
        $openDone = [double](@($rows | Where-Object { $_.second -lt $openSpan }) | Measure-Object completed -Sum).Sum
        $pct = { param($v) '{0:N1}% of {1:N0}/s' -f (100 * $v / $rate), $rate }
        $overall = (& $zero $inWindow) / $duration
        $lines += & $kv 'Overall average' ('{0:N1}/s = {1:N0} completed within the window / {2} s   ({3})' -f $overall, (& $zero $inWindow), $duration, (& $pct $overall))
        $openRate = $openDone / $openSpan
        $lines += & $kv "Opening (0-$openSpan s)" ('{0:N1}/s = {1:N0} completed in 0-{2} s / {2} s   ({3})' -f $openRate, $openDone, $openSpan, (& $pct $openRate))
        if ($duration -gt $openSpan) {
            $steadyRate = ((& $zero $inWindow) - $openDone) / ($duration - $openSpan)
            $lines += & $kv "Steady state ($openSpan-$duration s)" ('{0:N1}/s = {1:N0} completed in {2}-{3} s / {4} s   ({5})' -f $steadyRate, ((& $zero $inWindow) - $openDone), $openSpan, $duration, ($duration - $openSpan), (& $pct $steadyRate))
        }
        $sentText = '{0:N1}/s = {1:N0} sent / {2} s' -f ((& $zero $sentAll) / $duration), (& $zero $sentAll), $duration
        if ($null -ne $first -and $null -ne $last -and $last -gt $first) { $sentText += ('; {0:N1}/s over the actual sending duration' -f ((& $zero $sentAll) / (($last - $first) / 1000))) }
        $lines += & $kv 'Sent' $sentText
        $lines += "  First $([Math]::Min($open, $duration)) s, per second (exact k6 counters on the scenario clock):"
        $lines += ('  {0,-9} {1,10} {2,8} {3,10} {4,10} {5,15} {6,12}' -f 'second', 'scheduled', 'sent', 'completed', 'in flight', 'failed (sent)', 'sched.-sent')
        foreach ($r in @($rows | Where-Object { $_.second -lt [Math]::Min($open, $duration) })) {
            $lines += ('  {0,-9} {1,10:N0} {2,8:N0} {3,10:N0} {4,10:N0} {5,15:N0} {6,12:N0}' -f ('{0}-{1}' -f $r.second, ($r.second + 1)), $r.scheduled, $r.sent, $r.completed, $r.in_flight_end, $r.failed_by_send_second, $r.scheduled_minus_sent)
        }
        $lines += '  (in flight = sent - completed at the end of the second; failed (sent) = technical failures among the requests sent in that'
        $lines += "   second; every second of the window and the drain: $leaf.per-second.csv)"
    } else {
        $lines += "  $(if ($noData) { $noData } else { 'not available' })"
    }
    $samples = @(Read-K6ApiSamples "$out.k6api.ndjson")
    # The sample clock, from the samples themselves (window.txt may be missing): whole seconds end in 000.
    $clock = if ($samples.Count -eq 0) { 'n/a' } elseif (@($samples | Where-Object { $_.T % 1000 -ne 0 }).Count -gt 0) { 'milliseconds' } else { 'whole seconds' }
    if ($samples.Count -ge 2 -and $ws) {
        $stages = @(); try { $stages = @(Get-StagesOfRun $out) } catch { }
        @(ConvertTo-K6TimeSeries $samples $stages $ws $Endpoints) | Export-Csv -LiteralPath "$out.timeseries.csv" -NoTypeInformation -Encoding UTF8
        # Intervals entirely inside the window (100 ms tolerance at its end), rates over each one's measured length.
        $win = @()
        for ($i = 1; $i -lt $samples.Count; $i++) {
            $a = $samples[$i - 1]; $b = $samples[$i]
            $dt = ($b.T - $a.T) / 1000.0
            if ($dt -le 0 -or $a.T -lt $ws -or $b.T -gt $ws + 1000L * $duration + 100) { continue }
            $win += [pscustomobject]@{ Len = $dt
                Sent = ((Get-K6Value $b 'started_iterations') - (Get-K6Value $a 'started_iterations')) / $dt
                Done = ((Get-K6Value $b 'completed_requests') - (Get-K6Value $a 'completed_requests')) / $dt
                InFlight = (Get-K6Value $b 'started_iterations') - (Get-K6Value $b 'completed_requests')
                Dropped =(Get-K6Value $b 'dropped_iterations') - (Get-K6Value $a 'dropped_iterations') }
        }
        if ($win.Count -gt 0) {
            $st = { param($p) $x = $win | Measure-Object -Property $p -Minimum -Maximum -Average; '{0:N1} / {1:N1} / {2:N1}' -f $x.Minimum, $x.Average, $x.Maximum }
            $len = $win | Measure-Object Len -Minimum -Maximum
            $lines += "  Sampler (k6 REST API every 5 s; rates over the measured time between samples; sample clock: $clock):"
            $lines += ('    {0} intervals inside the window, {1:N3}-{2:N3} s long; per interval min / mean / max: sent/s {3}; completed/s {4}' -f $win.Count, $len.Minimum, $len.Maximum, (& $st 'Sent'), (& $st 'Done'))
            $lines += ('    in flight at a sample: max {0:N0}; busy VUs: k6 peak {1} of {2}; dropped in the window: {3:N0}; every interval: {4}.timeseries.csv' -f
                ($win | Measure-Object InFlight -Maximum).Maximum, (& $n0 (& $val 'vus' 'max')), (& $envv 'var MAX_VUS'), ($win | Measure-Object Dropped -Sum).Sum, $leaf)
        }
    } else {
        $lines += '  Sampler: no k6 REST API samples in the window'
        if (-not (Test-Path "$out.k6api.ndjson")) { $notes.Add("$leaf.k6api.ndjson missing") }
    }
    $lines += ''

    # E. Latency
    $lines += 'E. API latency (k6 client, network included; ms)'
    if ($measured) {
        $lines += ('  {0,-10} {1,-8} {2,9} {3,7} {4,7} {5,7} {6,7} {7,7}' -f 'endpoint', 'phase', 'requests', 'avg', 'p50', 'p95', 'p99', 'max')
        foreach ($e in $Endpoints) {
            foreach ($ph in @(@('all', "http_req_duration{name:$e}"), @("0-$open s", "http_req_duration{name:$e,phase:open}"), @("$open-$duration s", "http_req_duration{name:$e,phase:steady}"))) {
                $k = $ph[1]
                $count = if ($ph[0] -eq 'all') { & $val "completed_requests{name:$e}" } else { $null }
                $lines += ('  {0,-10} {1,-8} {2,9} {3,7} {4,7} {5,7} {6,7} {7,7}' -f $e, $ph[0], $(if ($null -ne $count) { '{0:N0}' -f $count } else { '' }),
                    (& $n0 (& $val $k 'avg')), (& $n0 (& $val $k 'med')), (& $n0 (& $val $k 'p(95)')), (& $n0 (& $val $k 'p(99)')), (& $n0 (& $val $k 'max')))
            }
        }
        $lines += "  Connection setup and waiting (every VU connects with its first request; 0-$open s = requests sent then):"
        $lines += ('  {0,-26} {1,-8} {2,7} {3,7} {4,7} {5,7}' -f 'metric', 'phase', 'avg', 'p95', 'p99', 'max')
        foreach ($metric in 'http_req_blocked', 'http_req_connecting', 'http_req_tls_handshaking', 'http_req_waiting') {
            foreach ($ph in @(@('all', $metric), @("0-$open s", "$metric{phase:open}"), @("$open-$duration s", "$metric{phase:steady}"))) {
                $k = $ph[1]
                $lines += ('  {0,-26} {1,-8} {2,7} {3,7} {4,7} {5,7}' -f $metric, $ph[0], (& $n1 (& $val $k 'avg')), (& $n1 (& $val $k 'p(95)')), (& $n1 (& $val $k 'p(99)')), (& $n1 (& $val $k 'max')))
            }
        }
    } else { $lines += "  $noData" }
    $lines += ''

    # F. Errors
    $lines += 'F. Request errors (performance results; execution errors: section J)'
    if ($measured) {
        $failRate = & $val 'http_req_failed{scenario:load}' 'value'
        $lines += & $kv 'Technical failures' ('{0:N0} of {1:N0} sent ({2})' -f (& $zero (& $val 'http_req_failed{scenario:load}' 'passes')), (& $zero $sentAll), $(if ($null -ne $failRate) { '{0:N3}%' -f (100 * $failRate) } else { 'n/a' }))
        $lines += & $kv 'Capacity answers 503 / 429' ('{0:N0} / {1:N0}' -f (& $zero (& $val 'capacity{status:503}')), (& $zero (& $val 'capacity{status:429}')))
        $lines += & $kv 'Unexpected HTTP status' (& $n0 (& $val 'failure{kind:unexpected_http}'))
        $lines += & $kv 'No response' ('{0} (timeout or network error)' -f (& $n0 (& $val 'failure{kind:no_response}')))
        $lines += & $kv 'Business rejections (409)' ('{0:N0} expected answers: SPACE_ALREADY_RESERVED {1:N0}, VEHICLE_ALREADY_RESERVED {2:N0}, INSUFFICIENT_BALANCE {3:N0}' -f
            (& $zero (& $val 'business')), (& $zero (& $val 'business{code:SPACE_ALREADY_RESERVED}')), (& $zero (& $val 'business{code:VEHICLE_ALREADY_RESERVED}')), (& $zero (& $val 'business{code:INSUFFICIENT_BALANCE}')))
        $lines += & $kv 'Reservations created (201)' ('{0:N0} (repeats of a won reservation included)' -f (& $zero (& $val 'success{name:reserve}')))
    } else { $lines += "  $noData" }
    $lines += ''

    # G, H: the reused Cloud Monitoring summary and database audit, unchanged.
    $lines += "G. Cloud Run autoscaling and resources (Cloud Monitoring, 1-minute points; $leaf.monitoring.txt)"
    if ($issueText['monitoring']) { $lines += "  incomplete: $($issueText['monitoring'])" }
    if (Test-Path -LiteralPath "$out.monitoring.txt") { $lines += @(Get-Content -LiteralPath "$out.monitoring.txt" | ForEach-Object { "  $_" }) }
    else {
        $lines += '  not available'
        if (-not $issueText['monitoring']) { $notes.Add("$leaf.monitoring.txt missing: not collected yet") }
    }
    $lines += ''
    $lines += "H. Database consistency (audit after the run; $leaf.audit.txt)"
    if (Test-Path -LiteralPath "$out.audit.txt") { $lines += @(Get-Content -LiteralPath "$out.audit.txt" | Where-Object { $_.Trim() } | ForEach-Object { "  $_" }) }
    else {
        $lines += "  not available$(if ($issueText['audit']) { ": $($issueText['audit'])" })"
        if (-not $issueText['audit']) { $notes.Add("$leaf.audit.txt missing: not collected yet") }
    }
    $lines += ''

    # I. Load generator: numbers only (Get-GeneratorSummary without its verdict line). Get-GeneratorSummary takes the
    # samples from From - 5 s to To + 5 s: the ranges below are shifted by 5 s so they start at the scenario start.
    $lines += 'I. Load generator (VM samples every 1 s in the opening, 5 s after; from the scenario start, numbers only)'
    $genSamples = @(Read-GeneratorSamples "$out.generator.csv")
    if ($genSamples.Count -ge 2 -and $ws) {
        $endMs = $ws + [long](1000 * [Math]::Max([double]$duration, $(if ($null -ne $lastDone) { $lastDone / 1000 } else { [double]$duration })))
        foreach ($part in @(@("opening 0-$([Math]::Min($open, $duration)) s", ($ws + 1000L * [Math]::Min($open, $duration))), @('whole run', $endMs))) {
            $g = @(Get-GeneratorSummary $genSamples ($ws + 5000) ($part[1] - 5000) $part[0])
            if ($g.Count -gt 1) { $g = @($g[0..($g.Count - 2)]) }
            $lines += @($g | ForEach-Object { "  $_" })
        }
    } else {
        $lines += '  not available: no load-generator samples'
        if (-not (Test-Path "$out.generator.csv")) { $notes.Add("$leaf.generator.csv missing") }
    }
    $lines += ''

    # J. Execution and data collection
    $code = & $envv 'k6_exit_code'
    $lines += 'J. Execution and data collection'
    $lines += & $kv 'k6 exit code' $(if ($code -eq '0') { '0 (k6 ran to the end; this test has no pass/fail thresholds)' } elseif ($code -eq '-1') { 'unknown (no window.txt)' } elseif ($code) { "$code (k6 did not run normally: see $leaf.k6.log)" } else { 'not collected yet' })
    if ($preparedRun) {
        $pCode = & $envv 'prepare_exit_code'
        $lines += & $kv 'k6 preparation exit code' $(if ($pCode -eq '0') { '0 (the preparation ran to the end; its figures: section P)' } elseif ($pCode) { "$pCode (the preparation did not run normally: section P, $leaf.prepare.k6.log); the measured run went ahead" } else { 'unknown (not recorded)' })
        foreach ($f in 'prepare.json', 'prepare.k6.log') { if (-not (Test-Path -LiteralPath "$out.$f")) { $notes.Add("$leaf.$f missing (preparation evidence)") } }
    }
    $lines += & $kv 'Run (UTC)' "$(& $envv 'run_started') - $(& $envv 'run_ended')"
    $lines += & $kv 'Sample clock' $clock
    if ($log) {
        $sum = Get-K6LogSummary $log
        $lines += & $kv 'k6 log' ('{0:N0} error lines, {1:N0} warning lines' -f $sum.Errors, $sum.Warnings)
        foreach ($t in $sum.Top) { $lines += ('    {0,7:N0} x {1}' -f $t.Value, $t.Key) }
    }
    foreach ($k in $issueText.Keys | Sort-Object) { $notes.Add("$($issueText[$k]) (collect step: $k)") }
    if ($notes.Count -gt 0) {
        $lines += '  Missing or incomplete data:'
        foreach ($n in $notes) { $lines += "    - $n" }
    } else { $lines += '  Missing or incomplete data: none' }
    $lines += ''
    $lines += 'Numbers only: no automatic verdict. Raw evidence: the files below, k6 dashboard (1-s periods) in the .dashboard.html.'
    $lines | Out-File -FilePath "$out.report.txt" -Encoding utf8

    $lines | ForEach-Object { Write-Host $_ }
    Write-Host ''
    Write-Host "Results: $ResultsDir"
    foreach ($f in 'report.txt', 'per-second.csv', 'timeseries.csv', 'monitoring.txt', 'monitoring.csv', 'audit.txt', 'issues.txt', 'json', 'k6.log', 'generator.csv', 'k6api.ndjson', 'dashboard.html', 'prepare.json', 'prepare.k6.log', 'env.txt') {
        if (Test-Path -LiteralPath "$out.$f") { Write-Host "  $leaf.$f" }
    }
}

# ---------------------------------------------------------------------------------------------------------------
# Actions
# ---------------------------------------------------------------------------------------------------------------

if ($Action -ne 'reset' -and $MinInstances -ne '') { throw '-MinInstances belongs to reset.' }
# A finished or active run's folder: prepared-spike/ for run-prepared runs, else spike/.
if ($Action -in 'attach', 'collect', 'report', 'monitor', 'verify') { Use-ResultsDirOf $Name }
switch ($Action) {
    { $_ -in 'create', 'start', 'stop', 'delete', 'resize', 'reset', 'cleanup' } {
        $toolArgs = @($Action)
        if ($Action -in 'create', 'resize') { $toolArgs += @('-MachineType', $MachineType) }
        if ($Action -eq 'reset' -and $MinInstances -ne '') { $toolArgs += @('-MinInstances', $MinInstances) }
        if ($Force) { $toolArgs += '-Force' }
        exit (Invoke-VmTool $toolArgs)
    }
    'status' { Invoke-Status }
    'run' { Invoke-SpikeRun }
    'run-prepared' { Invoke-SpikeRun -Prepared }
    'attach' { $runName = Resolve-RunName; if (Invoke-Attach $runName) { Invoke-Collect $runName } }
    'collect' { Invoke-Collect (Resolve-RunName) }
    'abort' { Invoke-Abort }
    'report' { if (-not $Name) { throw 'report needs the NAME of a run.' }; Write-SpikeReport $Name }
    'monitor' { if (-not $Name) { throw 'monitor needs the NAME of a run.' }; Invoke-Monitor }
    'verify' { $file = ''; if ($Name) { $file = Join-Path $ResultsDir "$Name.audit.txt" }; Invoke-Verify $file }
}
