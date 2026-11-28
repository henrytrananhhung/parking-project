<#
  Observation helpers of run-load-test.ps1 (dot-sourced; Windows PowerShell 5.1 or later). Pure functions apart from
  the sampler job, so they can be tried offline against files.

  Per k6 run (one per load test: the connect phase, then the measured window), every 5 s:
    NAME.generator.csv   the load generator: k6 process CPU and memory, machine CPU and memory, network bytes, TCP
                         connections, retransmitted segments (on this machine: Windows performance counters; on Cloud
                         Build: /proc, written by cloud-build/run-k6.sh in the same columns)
    NAME.k6api.ndjson    k6's own metrics as its REST API reports them (cumulative counts, VUs, dropped iterations)
  From them the report derives NAME.timeseries.csv (per 5-s interval: requests sent and answered by outcome, dropped
  iterations, active VUs, average latency) and per-stage summaries. Stages come from the k6 output: the connect phase
  ("connect phase: R/s for S s"), window-start, OPEN_SECONDS and DURATION.
#>

$GeneratorColumns = 'time_ms,cpus,k6_cpu_s,k6_mem_mb,machine_cpu_pct,machine_mem_used_pct,net_rx_bytes,net_tx_bytes,link_mbps,tcp_established,tcp_conn_failures,tcp_resets,tcp_retrans_segs,tcp_out_segs'
$K6ApiAddress = '127.0.0.1:6565'

# ---------------------------------------------------------------------------------------------------------------
# Sampler (this machine): a background job that runs while k6 runs
# ---------------------------------------------------------------------------------------------------------------

$GeneratorSampler = {
    param([string]$GeneratorCsv, [string]$ApiFile, [string]$StopFile, [int]$IntervalSeconds, [string]$ApiUrl, [string]$Columns, [string]$LogFile)
    # Machine-wide counters (all processes, all interfaces): close other heavy network use during a run.
    # Once k6 has logged window-start (in its log file, $LogFile), samples are taken at window-start + k x the interval,
    # so the stage boundaries (connect, window, open/steady, drain: multiples of 5 s by default) fall on samples.
    $ErrorActionPreference = 'SilentlyContinue'
    $Columns | Out-File -FilePath $GeneratorCsv -Encoding ascii
    # Appends one line, sharing the file with readers (the console progress reads the ndjson while k6 runs): Add-Content
    # failed there with "being used by another process" and a sample was lost. Retried briefly if Windows still refuses.
    $append = {
        param([string]$Path, [string]$Line)
        $bytes = [Text.Encoding]::ASCII.GetBytes($Line + "`r`n")
        for ($try = 1; $try -le 10; $try++) {
            try {
                $fs = [IO.File]::Open($Path, [IO.FileMode]::Append, [IO.FileAccess]::Write, [IO.FileShare]::ReadWrite)
                try { $fs.Write($bytes, 0, $bytes.Length) } finally { $fs.Dispose() }
                return
            } catch { [Threading.Thread]::Sleep(50) }
        }
    }
    $cpus = [Environment]::ProcessorCount
    $inv = [Globalization.CultureInfo]::InvariantCulture
    $intervalMs = 1000L * $IntervalSeconds
    $align = $null
    # The first HTTP and CIM calls of a new PowerShell process take seconds (proxy detection, provider load): make them
    # before the first tick, so a slow first round does not skip the sample at window-start. k6's API is local: no proxy.
    [System.Net.WebRequest]::DefaultWebProxy = $null
    try { $null = Invoke-WebRequest -UseBasicParsing -Uri $ApiUrl -TimeoutSec 1 } catch { }
    $null = Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'"
    $null = Get-CimInstance Win32_PerfRawData_Tcpip_NetworkInterface; $null = Get-CimInstance Win32_PerfRawData_Tcpip_TCPv4
    while (-not (Test-Path -LiteralPath $StopFile)) {
        $t = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        $k6 = Get-Process -Name k6 -ErrorAction SilentlyContinue | Select-Object -First 1
        # k6's metrics first, right at the tick: the machine counters below take about 0.6 s to read.
        if ($k6) {
            try {
                $api = Invoke-WebRequest -UseBasicParsing -Uri $ApiUrl -TimeoutSec 3
                & $append $ApiFile ('{"t":' + $t + ',"m":' + ($api.Content -replace "[`r`n]+", ' ') + '}')
            } catch { }
        }
        $k6Cpu = ''; $k6Mem = ''
        if ($k6) {
            $k6Cpu = $k6.TotalProcessorTime.TotalSeconds.ToString('F2', $inv)
            $k6Mem = ($k6.WorkingSet64 / 1MB).ToString('F0', $inv)
        }
        $cpu = (Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'").PercentProcessorTime
        $os = Get-CimInstance Win32_OperatingSystem
        $mem = (100 * (1 - $os.FreePhysicalMemory / $os.TotalVisibleMemorySize)).ToString('F1', $inv)
        $nics = @(Get-CimInstance Win32_PerfRawData_Tcpip_NetworkInterface)
        $rx = [double]($nics | Measure-Object -Property BytesReceivedPersec -Sum).Sum
        $tx = [double]($nics | Measure-Object -Property BytesSentPersec -Sum).Sum
        # The link of the busiest interface (most bytes since boot): the one the load goes through.
        $busiest = $nics | Sort-Object { [double]$_.BytesTotalPersec } -Descending | Select-Object -First 1
        $link = ''
        if ($busiest -and $busiest.CurrentBandwidth) { $link = ([double]$busiest.CurrentBandwidth / 1e6).ToString('F0', $inv) }
        $tcp = @(Get-CimInstance Win32_PerfRawData_Tcpip_TCPv4) + @(Get-CimInstance Win32_PerfRawData_Tcpip_TCPv6)
        $sum = { param($p) [double]($tcp | Measure-Object -Property $p -Sum).Sum }
        $row = @($t, $cpus, $k6Cpu, $k6Mem, $cpu, $mem, $rx.ToString('F0', $inv), $tx.ToString('F0', $inv), $link,
            (& $sum 'ConnectionsEstablished'), (& $sum 'ConnectionFailures'), (& $sum 'ConnectionsReset'),
            (& $sum 'SegmentsRetransmittedPersec'), (& $sum 'SegmentsSentPersec')) -join ','
        & $append $GeneratorCsv $row
        if ($null -eq $align -and (Test-Path -LiteralPath $LogFile)) {
            if ((Get-Content -LiteralPath $LogFile -Raw) -match 'window-start=(\d+)') { $align = [long]$Matches[1] }
        }
        $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        if ($null -ne $align) { $next = $align + ([Math]::Floor(($now - $align) / $intervalMs) + 1) * $intervalMs }
        else { $next = $t + $intervalMs }
        if ($next -gt $now) { Start-Sleep -Milliseconds ([int]($next - $now)) }
    }
}

function Start-GeneratorSampler([string]$OutBase, [int]$IntervalSeconds = 5) {
    # Returns a handle for Stop-GeneratorSampler. Old files of the same run are replaced.
    $stop = "$OutBase.sampler-stop"
    foreach ($f in "$OutBase.generator.csv", "$OutBase.k6api.ndjson", $stop) { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue }
    $job = Start-Job -ScriptBlock $GeneratorSampler -ArgumentList "$OutBase.generator.csv", "$OutBase.k6api.ndjson", $stop,
        $IntervalSeconds, "http://$K6ApiAddress/v1/metrics", $GeneratorColumns, "$OutBase.k6.log"
    return [pscustomobject]@{ Job = $job; StopFile = $stop }
}

function Stop-GeneratorSampler($Handle) {
    if (-not $Handle) { return }
    Set-Content -LiteralPath $Handle.StopFile -Value 'stop' -Encoding ascii
    $null = Wait-Job -Job $Handle.Job -Timeout 20
    Remove-Job -Job $Handle.Job -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $Handle.StopFile -Force -ErrorAction SilentlyContinue
}

# ---------------------------------------------------------------------------------------------------------------
# Stages of a run, from the k6 output
# ---------------------------------------------------------------------------------------------------------------

function Show-K6Progress([string]$OutBase, [hashtable]$State, [int]$DurationSeconds) {
    # Console progress while k6 runs, from the sampler's 5-s samples (OutBase.k6api.ndjson) and k6's log: the connect
    # phase, then every 10 s of the window its elapsed time and throughput. $State keeps what was read and shown.
    if ($null -eq $State.Ws) {
        $marks = Get-K6Marks "$OutBase.k6.log"
        if (-not $marks) { return }
        $State.Ws = $marks.WindowStartMs
        Write-Host ('== Connection initialization: {0} s, about {1} new HTTPS connections/s, read-only requests (not measured)' -f $marks.ConnectSeconds, $marks.ConnectRate)
    }
    if (-not (Test-Path -LiteralPath "$OutBase.k6api.ndjson")) { return }
    # Read while the sampler appends: shared access, and only complete lines (a line being written is read next time).
    # If Windows refuses the file for a moment, this tick shows nothing and the next one (1 s later) reads it.
    try {
        $fs = [IO.File]::Open("$OutBase.k6api.ndjson", [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
        try { $text = (New-Object IO.StreamReader($fs)).ReadToEnd() } finally { $fs.Dispose() }
    } catch { return }
    $lines = @($text.Substring(0, $text.LastIndexOf("`n") + 1) -split "`r?`n" | Where-Object { $_ })
    for ($i = $State.Count; $i -lt $lines.Count; $i++) {
        try { $o = $lines[$i] | ConvertFrom-Json } catch { continue }
        $m = @{}
        foreach ($d in @($o.m.data)) { if ($d.id) { $m[$d.id] = $d.attributes.sample } }
        $s = [pscustomobject]@{ T = [long]$o.t; M = $m }
        $elapsed = ($s.T - $State.Ws) / 1000.0
        if ($elapsed -ge -0.5 -and -not $State.Opened) {
            $State.Opened = $true
            Write-Host ('== Measured window: {0:N0} s' -f $DurationSeconds)
        }
        if ($State.Prev -and $elapsed -gt 0.5 -and $elapsed -le $DurationSeconds + 0.5) {
            $bucket = [int][Math]::Floor(($elapsed + 0.5) / 10)
            if ($bucket -gt $State.Bucket) {
                $State.Bucket = $bucket
                $dt = ($s.T - $State.Prev.T) / 1000.0
                $sent = ((Get-K6Value $s 'started_iterations') - (Get-K6Value $State.Prev 'started_iterations')) / $dt
                $done = ((Get-K6Value $s 'completed_requests') - (Get-K6Value $State.Prev 'completed_requests')) / $dt
                Write-Host ('   {0,4:N0} s / {1} s   sent {2,7:N0} requests/s   completed {3,7:N0} requests/s' -f $elapsed, $DurationSeconds, $sent, $done)
            }
        }
        if ($elapsed -gt $DurationSeconds + 0.5 -and -not $State.Closed) {
            $State.Closed = $true
            Write-Host '== Measured window complete: waiting for requests still in flight'
        }
        $State.Prev = $s
    }
    $State.Count = $lines.Count
}

function Get-K6LogFile([string]$OutBase) {
    # The k6 log of a run: OutBase.k6.log (k6's own log file), or OutBase.txt (the console output older runs kept).
    if (Test-Path -LiteralPath "$OutBase.k6.log") { return "$OutBase.k6.log" }
    return "$OutBase.txt"
}

function Get-K6Marks([string]$TxtFile) {
    # window-start (unix ms) and the connect phase (seconds) a k6 run logged; $null when absent.
    if (-not (Test-Path -LiteralPath $TxtFile)) { return $null }
    # [string]: k6 creates its log file before it writes to it, and Get-Content -Raw of an empty file returns no value,
    # on which -notmatch returns an empty result (not $true) without setting $Matches.
    $txt = [string](Get-Content -LiteralPath $TxtFile -Raw)
    if ($txt -notmatch 'window-start=(\d+)') { return $null }
    $ws = [long]$Matches[1]
    $connect = 0; $connectRate = 0
    if ($txt -match 'connect phase: (\d+)/s for (\d+) s') { $connectRate = [int]$Matches[1]; $connect = [int]$Matches[2] }
    return [pscustomobject]@{ WindowStartMs = $ws; ConnectSeconds = $connect; ConnectRate = $connectRate }
}

function Get-RunStages([string]$OutBase, [int]$DurationSeconds, [int]$OpenSeconds, [int]$WarmupSeconds, [long]$RunEndedMs) {
    # Ordered stages (Name, FromMs, ToMs) of the run: connect, open, steady, drain. Results of the older two-run flow
    # also had a warm-up k6 run (NAME-warmup.txt, env.txt "warmup=60s at 750/s"): its stages come first.
    $stages = @()
    $w = Get-K6Marks (Get-K6LogFile "$OutBase-warmup")
    if ($w -and $WarmupSeconds -gt 0) {
        if ($w.ConnectSeconds -gt 0) { $stages += [pscustomobject]@{ Name = 'warm-up connect'; FromMs = $w.WindowStartMs - 1000L * $w.ConnectSeconds; ToMs = $w.WindowStartMs } }
        $stages += [pscustomobject]@{ Name = 'warm-up'; FromMs = $w.WindowStartMs; ToMs = $w.WindowStartMs + 1000L * $WarmupSeconds }
    }
    $m = Get-K6Marks (Get-K6LogFile $OutBase)
    if ($m) {
        $ws = $m.WindowStartMs
        if ($m.ConnectSeconds -gt 0) { $stages += [pscustomobject]@{ Name = 'connect'; FromMs = $ws - 1000L * $m.ConnectSeconds; ToMs = $ws } }
        $openEnd = $ws + 1000L * [Math]::Min($OpenSeconds, $DurationSeconds)
        $end = $ws + 1000L * $DurationSeconds
        $stages += [pscustomobject]@{ Name = 'open'; FromMs = $ws; ToMs = $openEnd }
        if ($end -gt $openEnd) { $stages += [pscustomobject]@{ Name = 'steady'; FromMs = $openEnd; ToMs = $end } }
        $drainEnd = [Math]::Max($RunEndedMs, $end)
        if ($drainEnd -gt $end) { $stages += [pscustomobject]@{ Name = 'drain'; FromMs = $end; ToMs = $drainEnd } }
    }
    return $stages
}

function Get-StageOf([long]$TimeMs, $Stages) {
    foreach ($s in $Stages) { if ($TimeMs -gt $s.FromMs -and $TimeMs -le $s.ToMs) { return $s.Name } }
    return ''
}

function Get-StageMix([long]$FromMs, [long]$ToMs, $Stages) {
    # "warm-up 40s + connect 20s": seconds of each stage inside [From, To).
    $parts = @()
    foreach ($s in $Stages) {
        $overlap = [Math]::Min($ToMs, $s.ToMs) - [Math]::Max($FromMs, $s.FromMs)
        if ($overlap -ge 1000) { $parts += '{0} {1}s' -f $s.Name, [int][Math]::Round($overlap / 1000) }
    }
    if ($parts.Count -eq 0) { return '-' }
    return $parts -join ' + '
}

# ---------------------------------------------------------------------------------------------------------------
# Load generator summary
# ---------------------------------------------------------------------------------------------------------------

function Read-GeneratorSamples([string]$CsvFile) {
    if (-not (Test-Path -LiteralPath $CsvFile)) { return @() }
    $num = {
        param($v)
        $d = 0.0
        if ([double]::TryParse("$v", [Globalization.NumberStyles]::Float, [Globalization.CultureInfo]::InvariantCulture, [ref]$d)) { return $d }
        return $null
    }
    $rows = @()
    foreach ($r in (Import-Csv -LiteralPath $CsvFile)) {
        $o = [ordered]@{}
        foreach ($p in $r.PSObject.Properties) { $o[$p.Name] = & $num $p.Value }
        $rows += [pscustomobject]$o
    }
    return $rows
}

function Get-GeneratorSummary($Samples, [long]$FromMs, [long]$ToMs, [string]$Label) {
    # Lines about the load generator between From and To (5-s intervals), with a verdict. Heuristic limits: 90% CPU or
    # memory, 80% of the link, 1% retransmitted TCP segments.
    $in = @($Samples | Where-Object { $_.time_ms -ge $FromMs - 5000 -and $_.time_ms -le $ToMs + 5000 })
    if ($in.Count -lt 2) { return @("load generator ($Label): no samples") }
    $cpus = ($in | Where-Object { $_.cpus } | Select-Object -First 1).cpus
    $k6Cores = @(); $rxMbps = @(); $txMbps = @(); $retransPct = @()
    for ($i = 1; $i -lt $in.Count; $i++) {
        $a = $in[$i - 1]; $b = $in[$i]
        $dt = ($b.time_ms - $a.time_ms) / 1000.0
        if ($dt -le 0) { continue }
        if ($null -ne $a.k6_cpu_s -and $null -ne $b.k6_cpu_s -and $b.k6_cpu_s -ge $a.k6_cpu_s) { $k6Cores += ($b.k6_cpu_s - $a.k6_cpu_s) / $dt }
        if ($null -ne $a.net_rx_bytes -and $b.net_rx_bytes -ge $a.net_rx_bytes) { $rxMbps += 8 * ($b.net_rx_bytes - $a.net_rx_bytes) / $dt / 1e6 }
        if ($null -ne $a.net_tx_bytes -and $b.net_tx_bytes -ge $a.net_tx_bytes) { $txMbps += 8 * ($b.net_tx_bytes - $a.net_tx_bytes) / $dt / 1e6 }
        $out = $b.tcp_out_segs - $a.tcp_out_segs
        if ($out -gt 0) { $retransPct += 100 * ($b.tcp_retrans_segs - $a.tcp_retrans_segs) / $out }
    }
    $stat = {
        param($values)
        $v = @($values | Where-Object { $null -ne $_ })
        if ($v.Count -eq 0) { return $null }
        $m = $v | Measure-Object -Average -Maximum
        return [pscustomobject]@{ Avg = $m.Average; Max = $m.Maximum }
    }
    $k6 = & $stat $k6Cores
    $mc = & $stat ($in | ForEach-Object { $_.machine_cpu_pct })
    $mm = & $stat ($in | ForEach-Object { $_.machine_mem_used_pct })
    $k6m = & $stat ($in | ForEach-Object { $_.k6_mem_mb })
    $rx = & $stat $rxMbps; $tx = & $stat $txMbps; $rt = & $stat $retransPct
    $est = & $stat ($in | ForEach-Object { $_.tcp_established })
    $link = ($in | Where-Object { $_.link_mbps } | Select-Object -Last 1).link_mbps
    $first = $in[0]; $last = $in[-1]
    $fails = $last.tcp_conn_failures - $first.tcp_conn_failures
    $resets = $last.tcp_resets - $first.tcp_resets
    $lines = @()
    $cpuText = if ($k6) { '{0:N2} cores avg, {1:N2} peak (of {2} logical CPUs: {3:N0}% peak)' -f $k6.Avg, $k6.Max, $cpus, (100 * $k6.Max / [Math]::Max(1, $cpus)) } else { 'n/a' }
    $machineText = if ($mc) { '{0:N0}% avg, {1:N0}% peak' -f $mc.Avg, $mc.Max } else { 'n/a' }
    $lines += "load generator ($Label): k6 CPU $cpuText; machine CPU $machineText"
    $lines += ('load generator ({0}): k6 memory peak {1} MB; machine memory peak {2}' -f $Label,
        $(if ($k6m) { '{0:N0}' -f $k6m.Max } else { 'n/a' }), $(if ($mm) { '{0:N0}%' -f $mm.Max } else { 'n/a' }))
    $lines += ('load generator ({0}): network in {1}, out {2} Mbit/s (avg/peak){3}; TCP established peak {4}, retransmitted {5} of segments sent (avg/peak), connection failures {6}, resets {7}' -f $Label,
        $(if ($rx) { '{0:N1}/{1:N1}' -f $rx.Avg, $rx.Max } else { 'n/a' }), $(if ($tx) { '{0:N1}/{1:N1}' -f $tx.Avg, $tx.Max } else { 'n/a' }),
        $(if ($link) { ", link $link Mbit/s" } else { '' }), $(if ($est) { '{0:N0}' -f $est.Max } else { 'n/a' }),
        $(if ($rt) { '{0:N2}%/{1:N2}%' -f $rt.Avg, $rt.Max } else { 'n/a' }), $fails, $resets)
    $limits = @()
    if ($mc -and $mc.Max -ge 90) { $limits += 'machine CPU' }
    if ($k6 -and $cpus -and $k6.Max -ge 0.9 * $cpus) { $limits += 'k6 CPU' }
    if ($mm -and $mm.Max -ge 90) { $limits += 'memory' }
    if ($link -and $rx -and ($rx.Max -ge 0.8 * $link -or $tx.Max -ge 0.8 * $link)) { $limits += 'network bandwidth' }
    if ($rt -and $rt.Max -ge 1) { $limits += 'TCP retransmissions' }
    if ($limits.Count -gt 0) {
        $lines += "load generator ($Label): AT ITS LIMIT ($($limits -join ', ')): its latency and drop figures may be inflated"
    } else {
        $lines += "load generator ($Label): OK (CPU and memory below 90%, network below 80% of the link, retransmissions below 1%)"
    }
    return $lines
}

# ---------------------------------------------------------------------------------------------------------------
# k6 time series (from its REST API samples)
# ---------------------------------------------------------------------------------------------------------------

function Read-K6ApiSamples([string]$NdjsonFile) {
    # One object per sample: T (unix ms) and M, a hashtable metric id -> sample (count, avg, value, rate...).
    if (-not (Test-Path -LiteralPath $NdjsonFile)) { return @() }
    $samples = @()
    foreach ($line in (Get-Content -LiteralPath $NdjsonFile)) {
        if (-not $line.Trim()) { continue }
        try { $o = $line | ConvertFrom-Json } catch { continue }
        $m = @{}
        foreach ($d in @($o.m.data)) { if ($d.id) { $m[$d.id] = $d.attributes.sample } }
        $samples += [pscustomobject]@{ T = [long]$o.t; M = $m }
    }
    return @($samples | Sort-Object T)
}

function Get-K6Value($Sample, [string]$Metric, [string]$Field = 'count') {
    $v = $Sample.M[$Metric]
    if ($null -eq $v -or $null -eq $v.$Field) { return 0.0 }
    return [double]$v.$Field
}

function ConvertTo-K6TimeSeries($Samples, $Stages, [long]$WindowStartMs, [string[]]$Endpoints) {
    # One row per interval between two samples. Rates are per second; latency is the interval's average, from k6's
    # cumulative averages and counts (k6's API has no per-interval percentiles: see the dashboard export for those).
    $rows = @()
    $inv = [Globalization.CultureInfo]::InvariantCulture
    for ($i = 1; $i -lt $Samples.Count; $i++) {
        $a = $Samples[$i - 1]; $b = $Samples[$i]
        $dt = ($b.T - $a.T) / 1000.0
        if ($dt -le 0) { continue }
        $d = { param($metric, $field = 'count') [Math]::Max(0, (Get-K6Value $b $metric $field) - (Get-K6Value $a $metric $field)) }
        $row = [ordered]@{
            t_s       = [Math]::Round(($b.T - $WindowStartMs) / 1000.0, 1)
            stage     = Get-StageOf ($a.T + ($b.T - $a.T) / 2) $Stages
            vus       = Get-K6Value $b 'vus' 'value'
            vus_max   = Get-K6Value $b 'vus_max' 'value'
            http_rps  = [Math]::Round((& $d 'http_reqs') / $dt, 1)
            sent_rps  = [Math]::Round((& $d 'started_iterations') / $dt, 1)
            connect_rps = [Math]::Round((& $d 'http_reqs{name:connect}') / $dt, 1)
            dropped   = & $d 'dropped_iterations'
            success   = & $d 'success'
            business  = & $d 'business'
            capacity  = & $d 'capacity'
            unexpected_http = & $d 'failure{kind:unexpected_http}'
            no_response = & $d 'failure{kind:no_response}'
        }
        # Interval average latency per endpoint: delta(avg x count) / delta(count).
        $sumMs = 0.0; $sumN = 0.0
        foreach ($e in $Endpoints) {
            $nA = Get-K6Value $a "completed_requests{name:$e}"; $nB = Get-K6Value $b "completed_requests{name:$e}"
            if ($nB -le 0 -and $nA -le 0) {   # older warm-up runs: no classified requests; count the endpoint's requests
                $nA = Get-K6Value $a "http_reqs{name:$e}"; $nB = Get-K6Value $b "http_reqs{name:$e}"
            }
            $totA = $nA * (Get-K6Value $a "http_req_duration{name:$e}" 'avg'); $totB = $nB * (Get-K6Value $b "http_req_duration{name:$e}" 'avg')
            $n = $nB - $nA
            $avg = ''
            if ($n -gt 0) { $avg = [Math]::Round([Math]::Max(0, ($totB - $totA) / $n), 0); $sumMs += [Math]::Max(0, $totB - $totA); $sumN += $n }
            $row["avg_ms_$e"] = $avg
        }
        $row['avg_ms'] = if ($sumN -gt 0) { [Math]::Round($sumMs / $sumN, 0) } else { '' }
        $rows += [pscustomobject]$row
    }
    return $rows
}

function Get-StageSummary($Rows, $Stages) {
    # One line per stage: rates, outcomes, drops, peak VUs and average latency over the stage's intervals.
    $lines = @('time series per stage (5-s intervals; NAME.timeseries.csv has every interval):',
        ('  {0,-16} {1,6} {2,8} {3,8} {4,8} {5,9} {6,9} {7,8} {8,8} {9,8} {10,8} {11,9}' -f 'stage', 'secs', 'http/s', 'sent/s', 'dropped', 'success', 'business', 'capacity', 'unexp.', 'no resp', 'VUs max', 'avg ms'))
    foreach ($s in $Stages) {
        $r = @($Rows | Where-Object { $_.stage -eq $s.Name })
        if ($r.Count -eq 0) { $lines += ('  {0,-16} no samples' -f $s.Name); continue }
        $secs = ($s.ToMs - $s.FromMs) / 1000.0
        $sum = { param($p) ($r | Measure-Object -Property $p -Sum).Sum }
        $avgRate = { param($p) ($r | Measure-Object -Property $p -Average).Average }
        $lat = @($r | Where-Object { "$($_.avg_ms)" -ne '' } | ForEach-Object { [double]$_.avg_ms })
        $latText = if ($lat.Count) { '{0:N0}' -f (($lat | Measure-Object -Average).Average) } else { '-' }
        $lines += ('  {0,-16} {1,6:N0} {2,8:N0} {3,8:N0} {4,8:N0} {5,9:N0} {6,9:N0} {7,8:N0} {8,8:N0} {9,8:N0} {10,8:N0} {11,9}' -f $s.Name, $secs,
            (& $avgRate 'http_rps'), (& $avgRate 'sent_rps'), (& $sum 'dropped'), (& $sum 'success'), (& $sum 'business'), (& $sum 'capacity'),
            (& $sum 'unexpected_http'), (& $sum 'no_response'), (($r | Measure-Object -Property vus -Maximum).Maximum), $latText)
    }
    $lines += '  (sums of 5-s samples aligned to window-start: approximate, and without what finished after k6''s last sample; the request'
    $lines += '   totals above are exact. An interval spanning two stages counts in the stage of its midpoint; avg ms = mean of interval averages)'
    return $lines
}
