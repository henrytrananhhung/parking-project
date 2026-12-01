<#
.SYNOPSIS
    Records presentation Video 01 (functional demonstration) from the real application, on this machine only.

.DESCRIPTION
    1. Checks Docker and that the port is free.
    2. On first use, creates .work\venv with Playwright + Chromium and imageio-ffmpeg (FFmpeg with H.264).
    3. Builds the Angular production bundle into .work\frontend (the frontend\dist folder is not touched).
    4. Starts the recording backend: gradlew bootRecordingRun = the real application with throwaway Testcontainers
       PostgreSQL and Redis, the production 20:00 Asia/Ho_Chi_Minh booking window, a simulated business clock
       (test code, src/integrationTest/.../recording) and 127.0.0.1 only.
    5. Runs recorder\record_functional_demo.py: 13 scenes in a headless browser, a check of every on-screen result,
       FFmpeg encode (1920x1080, H.264, 30 fps, silent).
    6. Stops the backend; Testcontainers removes both containers.

    Never touches GCP, the docker compose database or the operating system clock. Everything generated stays in
    .work\ (git-ignored) except the MP4. Takes about 4-6 minutes (first run longer: downloads and compile).

.PARAMETER BusinessDate
    Simulated business day, yyyy-MM-dd (default: today in Asia/Ho_Chi_Minh). Not in the past: the login token's
    expiry follows the simulated clock.

.EXAMPLE
    .\docs\presentation\demo\record-01-functional-demo.ps1

.EXAMPLE
    .\docs\presentation\demo\record-01-functional-demo.ps1 -SkipFrontendBuild -KeepFrames
#>
[CmdletBinding()]
param(
    [string]$BusinessDate,
    [int]$Port = 18080,
    [string]$Output,
    [switch]$SkipFrontendBuild,
    [switch]$KeepFrames
)

$ErrorActionPreference = 'Stop'
$demoDir = $PSScriptRoot
$repo = (Resolve-Path (Join-Path $demoDir '..\..\..')).Path
$work = Join-Path $demoDir '.work'
$venv = Join-Path $work 'venv'
$python = Join-Path $venv 'Scripts\python.exe'
$frontendOut = Join-Path $work 'frontend'
$pidFile = Join-Path $work 'backend.pid'
$backendLog = Join-Path $work 'backend.log'
$backendErr = Join-Path $work 'backend.err.log'
if (-not $Output) { $Output = Join-Path $demoDir '01-functional-demo.mp4' }

function Write-Step([string]$Text) { Write-Host "==> $Text" -ForegroundColor Cyan }
function Assert-ExitCode([string]$What) { if ($LASTEXITCODE -ne 0) { throw "$What failed (exit code $LASTEXITCODE)." } }
function ConvertTo-ForwardSlash([string]$Path) { return $Path -replace '\\', '/' }

# --- 1. Preconditions --------------------------------------------------------------------------------------------
$todayInBusinessZone = [DateTime]::UtcNow.AddHours(7).Date   # Asia/Ho_Chi_Minh is UTC+7 all year (no DST)
if ($BusinessDate) {
    $parsed = [DateTime]::ParseExact($BusinessDate, 'yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture)
    if ($parsed -lt $todayInBusinessZone) { throw "BusinessDate $BusinessDate is in the past (see Get-Help)." }
}
docker info --format '{{.ServerVersion}}' *> $null
if ($LASTEXITCODE -ne 0) { throw 'Docker is not running: start Docker Desktop (Testcontainers needs it).' }
if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
    throw "Port $Port is in use. Stop that process or pass -Port <free port>."
}
New-Item -ItemType Directory -Force $work | Out-Null

# --- 2. Recorder environment (isolated venv) ---------------------------------------------------------------------
if (-not (Test-Path $python)) {
    Write-Step 'Creating the recorder venv (.work\venv)'
    python -m venv $venv; Assert-ExitCode 'python -m venv'
}
& $python -c 'import playwright, imageio_ffmpeg' *> $null
if ($LASTEXITCODE -ne 0) {
    Write-Step 'Installing Playwright and imageio-ffmpeg into the venv'
    & $python -m pip install --disable-pip-version-check -q -r (Join-Path $demoDir 'recorder\requirements.txt')
    Assert-ExitCode 'pip install'
}
& $python -m playwright install chromium; Assert-ExitCode 'playwright install chromium'

# --- 3. Frontend production bundle --------------------------------------------------------------------------------
if (-not $SkipFrontendBuild -or -not (Test-Path (Join-Path $frontendOut 'browser\index.html'))) {
    Write-Step 'Building the Angular production bundle into .work\frontend'
    Push-Location (Join-Path $repo 'frontend')
    try {
        if (-not (Test-Path 'node_modules')) { npm ci --no-audit --no-fund; Assert-ExitCode 'npm ci' }
        npx ng build --configuration production --output-path $frontendOut; Assert-ExitCode 'ng build'
    } finally { Pop-Location }
}

# --- 4-6. Backend, recording, cleanup -----------------------------------------------------------------------------
$gradle = $null
try {
    Write-Step "Starting the recording backend on http://127.0.0.1:$Port (throwaway PostgreSQL and Redis)"
    Remove-Item $pidFile -ErrorAction SilentlyContinue
    $appArgs = @(
        "--server.port=$Port",
        "--spring.web.resources.static-locations=file:$(ConvertTo-ForwardSlash (Join-Path $frontendOut 'browser'))/",
        "--spring.pid.file=$(ConvertTo-ForwardSlash $pidFile)"
    )
    if ($BusinessDate) { $appArgs += "--recording.business-time=${BusinessDate}T19:58:00" }
    $quoted = $appArgs | ForEach-Object { if ($_ -match '\s') { "'$_'" } else { $_ } }
    $gradle = Start-Process -FilePath (Join-Path $repo 'backend\gradlew.bat') -NoNewWindow -PassThru `
        -WorkingDirectory (Join-Path $repo 'backend') -RedirectStandardOutput $backendLog -RedirectStandardError $backendErr `
        -ArgumentList @('-q', '--console=plain', 'bootRecordingRun', ('"--args=' + ($quoted -join ' ') + '"'))

    $deadline = (Get-Date).AddMinutes(6)
    $ready = $false
    while (-not $ready) {
        if ($gradle.HasExited) { throw "The backend stopped during startup. See $backendLog and $backendErr." }
        if ((Get-Date) -gt $deadline) { throw "The backend was not ready within 6 minutes. See $backendLog." }
        Start-Sleep -Seconds 2
        try {
            $health = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/actuator/health/readiness" -TimeoutSec 3
            $ready = $health.status -eq 'UP'
        } catch { $ready = $false }
    }
    $clock = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/recording/clock"
    Write-Host "    simulated business time $($clock.businessTime) $($clock.zone), opens $($clock.openTime), booking for $($clock.targetDate)"

    Write-Step 'Recording (headless Chromium, about 2.5 minutes of scenes), then encoding'
    $recorderArgs = @((Join-Path $demoDir 'recorder\record_functional_demo.py'), '--base-url', "http://127.0.0.1:$Port",
        '--out', $Output, '--work', (Join-Path $work 'run'))
    if ($KeepFrames) { $recorderArgs += '--keep-frames' }
    & $python @recorderArgs; Assert-ExitCode 'Recording'
    Write-Host "    run summary (checks, timeline): $(Join-Path $work 'run\run-summary.json')"
}
finally {
    Write-Step 'Stopping the recording backend'
    if (Test-Path $pidFile) {
        $appPid = [int](Get-Content $pidFile -Raw).Trim()
        $app = Get-CimInstance Win32_Process -Filter "ProcessId=$appPid" -ErrorAction SilentlyContinue
        if ($app -and $app.CommandLine -like '*FunctionalDemoRecordingApplication*') {
            Stop-Process -Id $appPid -Force
        }
        Remove-Item $pidFile -ErrorAction SilentlyContinue
    }
    if ($gradle -and -not $gradle.HasExited) { Stop-Process -Id $gradle.Id -Force -ErrorAction SilentlyContinue }
}
Write-Host "Done: $Output" -ForegroundColor Green
