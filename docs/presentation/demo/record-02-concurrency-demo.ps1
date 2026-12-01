<#
.SYNOPSIS
    Video 02 (1,000-user race + data integrity): capture the real race on GCP step by step, then render the MP4.

.DESCRIPTION
    Wraps EXISTING commands only; the race, its checks and its report are infra/load-test/vm-gcp/vm-load-test.ps1,
    unchanged. Steps (run them in this order; see recording-guide.md for the session preparation and approvals):

      before    GCP read  : the deployed board before the race (seeded load-test token, GET only), 80 of 80 free
      race      GCP COST  : vm-load-test.ps1 race NAME (k6 on the VM lt-k6; then collect: audit, checks, report)
      after     GCP read  : the deployed board after the race (F5), 80 of 80 reserved with plate suffixes
      verify    GCP read  : vm-load-test.ps1 verify (read-only money and booking audit; console only, so the run's
                            own NAME.audit.txt stays as written by collect)
      evidence  local     : copies infra/load-test/vm-gcp/results/NAME.* into raw/NAME/results/
      render    local     : builds 02-concurrency-demo.mp4 from raw/NAME/ (can be repeated any time)

    Raw evidence (terminal logs with a timestamp per line, live clips, board JSON, result copies) stays in
    docs/presentation/demo/raw/NAME/, separate from the edited MP4. Nothing here resets data or changes GCP settings.

.EXAMPLE
    .\docs\presentation\demo\record-02-concurrency-demo.ps1 before
    .\docs\presentation\demo\record-02-concurrency-demo.ps1 race
    .\docs\presentation\demo\record-02-concurrency-demo.ps1 after
    .\docs\presentation\demo\record-02-concurrency-demo.ps1 verify
    .\docs\presentation\demo\record-02-concurrency-demo.ps1 evidence
    .\docs\presentation\demo\record-02-concurrency-demo.ps1 render
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [ValidateSet('before', 'race', 'after', 'verify', 'evidence', 'render')]
    [string]$Step,
    [string]$Name = 'race-1000-video02',
    [int]$RaceUsers = 1000,
    [string]$Output
)

$ErrorActionPreference = 'Stop'
$demo = $PSScriptRoot
$repo = (Resolve-Path (Join-Path $demo '..\..\..')).Path
$python = Join-Path $demo '.work\venv\Scripts\python.exe'
$tools = Join-Path $demo 'tools'
$raw = Join-Path $demo "raw\$Name"
$results = Join-Path $repo 'infra\load-test\vm-gcp\results'
if (-not $Output) { $Output = Join-Path $demo '02-concurrency-demo.mp4' }
if (-not (Test-Path $python)) { throw 'Recorder venv missing: run .\docs\presentation\demo\record-01-functional-demo.ps1 once, or see recording-guide.md.' }
New-Item -ItemType Directory -Force $raw | Out-Null

function Invoke-Tool([string]$Script, [string[]]$Arguments) {
    Push-Location $tools
    try { & $python $Script @Arguments; if ($LASTEXITCODE -ne 0) { throw "$Script failed (exit code $LASTEXITCODE)." } }
    finally { Pop-Location }
}

switch ($Step) {
    'before' {
        Invoke-Tool 'live_capture.py' @('board', '--expect', 'free', '--out', $raw, '--label', 'before-board')
    }
    'race' {
        Invoke-Tool 'capture_run.py' @('--out', $raw, '--step', 'race', '--', 'infra/load-test/vm-gcp/vm-load-test.ps1',
            'race', $Name, '-RaceUsers', "$RaceUsers")
    }
    'after' {
        Invoke-Tool 'live_capture.py' @('board', '--expect', 'reserved', '--out', $raw, '--label', 'after-board')
    }
    'verify' {
        Invoke-Tool 'capture_run.py' @('--out', $raw, '--step', 'verify', '--', 'infra/load-test/vm-gcp/vm-load-test.ps1', 'verify')
    }
    'evidence' {
        $files = @(Get-ChildItem -LiteralPath $results -Filter "$Name.*" -File)
        if ($files.Count -eq 0) { throw "No results named $Name in $results (has the race's collect finished?)." }
        $dest = New-Item -ItemType Directory -Force (Join-Path $raw 'results')
        $files | Copy-Item -Destination $dest -Force
        Write-Host "copied $($files.Count) result files to $dest"
    }
    'render' {
        Invoke-Tool 'video02.py' @('render', '--raw', $raw, '--name', $Name, '--out', $Output)
    }
}
