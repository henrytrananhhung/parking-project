<#
  The GCP sustained load test with k6 on a dedicated Compute Engine VM in the service's region, instead of this
  machine (Wi-Fi) or Cloud Build (2 vCPUs at most in this project). Windows PowerShell 5.1 or later.
  Setup, runbook, costs and troubleshooting: infra/load-test/vm-gcp/README.md. Results: infra/load-test/vm-gcp/results/.

  Usage, from the repository root (.\infra\load-test\vm-gcp\vm-load-test.ps1 ACTION ...):
    VM:    create [-MachineType n2-standard-4|n2-standard-8]   start   stop   delete   status
           resize -MachineType n2-standard-8   (VM stopped)
    Test:  reset [-MinInstances N]       the gcp reset, after checking that no k6 runs on the VM
           run NAME [-Rate 1500] [-Duration 180s] [-Vus 2000|4000] [-ConnectSeconds 20] [-OpenSeconds 10]
                                         uploads, starts k6 detached on the VM, follows it, then collect
           race NAME [-RaceUsers 1000] [-RaceAt HH:mm:ss]
                                         the 8 PM race (gcp/race-test.js) from the VM: the racers reserve at the same
                                         moment (-RaceAt: an Asia/Ho_Chi_Minh clock time 2-15 minutes ahead); then collect
           attach [NAME]                 follow a running k6 again (after Ctrl+C or a lost connection)
           collect [NAME]                download the results, audit, Cloud Monitoring, report, capacity assessment (a race:
                                         audit, database and Redis checks, request logs, instances, race report)
           abort [NAME]                  stop k6 on the VM and delete its run folder and tokens
           report NAME | monitor NAME | verify [NAME]
           cleanup                       end of session: VM files, then the gcp cleanup (all load-test data, min 1)

  Reused (read only): gcp/run-load-test.ps1 (its functions and settings: lot, service info, audit, Cloud Monitoring,
  report, the race's checks and report; its reset, seed and cleanup actions), gcp/observe.ps1, gcp/sustained-load.js,
  gcp/race-test.js, shared/sustained-load-workload.js, gcp/cloud-build/run-k6.sh (the same k6 run as Cloud Build, same
  result files). vm-gcp/run-race.sh runs race-test.js on the VM with the laptop race's result files.
  The test users and tokens are the gcp session's: infra/load-test/gcp/.session/users.json (gcp seed).
#>
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [ValidateSet('create', 'start', 'stop', 'delete', 'resize', 'status', 'reset', 'run', 'race', 'attach', 'collect', 'abort', 'report', 'monitor', 'verify', 'cleanup')]
    [string]$Action,
    [Parameter(Position = 1)][string]$Name = '',
    [int]$RaceUsers = 1000,                      # race: racers (the first N seeded users)
    [string]$RaceAt = '',                        # race: the race moment as an Asia/Ho_Chi_Minh clock time; empty: 30 s after setup
    [int]$Rate = 1500,
    [string]$Duration = '180s',
    [ValidateRange(1, 10000)][int]$Vus = 2000,   # pre-allocated = maximum VUs (k6 docs: allocate VUs before the test)
    [int]$OpenSeconds = 10,
    [int]$ConnectSeconds = 20,
    [string]$MinInstances = '',                  # reset: handed to gcp/run-load-test.ps1 reset
    [ValidateSet('n2-standard-4', 'n2-standard-8')][string]$MachineType = 'n2-standard-4',   # create, resize
    [switch]$Force,                              # stop/delete/abort/cleanup without confirmation or run checks
    [string]$VmName = 'lt-k6',
    [string]$Zone = 'asia-southeast1-c',
    [string]$ProjectId = 'parking-project-demo-2026',
    [string]$Region = 'asia-southeast1'
)
$ErrorActionPreference = 'Stop'

$VmDir = $PSScriptRoot
$GcpDir = Join-Path (Split-Path -Parent $VmDir) 'gcp'
$GcpScript = Join-Path $GcpDir 'run-load-test.ps1'
$Cmd = '.\infra\load-test\vm-gcp\vm-load-test.ps1'
$Network = 'parking-vpc'                 # the existing VPC and subnet (setup-foundation.sh); the bastion sits there too
$Subnet = 'parking-run-subnet'
$IapRule = 'parking-allow-iap-ssh'       # existing firewall rule: tcp:22 from the IAP range only
$IapRange = '35.235.240.0/20'
$K6Image = 'grafana/k6:2.4.0'            # the image Cloud Build runs (cloudbuild.yaml); pinned in vm-helper.sh too
$SessionDir = Join-Path $VmDir '.session' # git-ignored: active run, last k6 end, short-lived staging copies of the tokens
$ActiveFile = Join-Path $SessionDir 'active-run.json'
$LastEndFile = Join-Path $SessionDir 'last-k6-end.txt'
$HelperFile = Join-Path $VmDir 'vm-helper.sh'
$CapacityTarget = 70                     # % CPU and memory: the headroom the VM must keep
$UsdPerHour = @{ 'n2-standard-4' = 0.24; 'n2-standard-8' = 0.48 }   # asia-southeast1 list price, estimate (README)

# ---------------------------------------------------------------------------------------------------------------
# Reuse: the functions and settings of gcp/run-load-test.ps1, taken from its syntax tree (that script is not run:
# its parameters and action switch are skipped), and gcp/observe.ps1. Only the results folder differs.
# ---------------------------------------------------------------------------------------------------------------
$Here = $GcpDir          # what the gcp functions call their own folder (SQL files, k6 scripts, .session)
$BaseUrl = ''            # gcp parameters its functions read
$InGcp = $false
$tokens = $null; $parseErrors = $null
$gcpAst = [System.Management.Automation.Language.Parser]::ParseFile($GcpScript, [ref]$tokens, [ref]$parseErrors)
if ($parseErrors.Count -gt 0) { throw "Cannot parse $GcpScript`: $($parseErrors[0].Message)" }
$gcpSettings = @(); $gcpFunctions = @()
foreach ($statement in $gcpAst.EndBlock.Statements) {
    if ($statement -is [System.Management.Automation.Language.FunctionDefinitionAst]) { $gcpFunctions += $statement.Extent.Text }
    elseif ($statement -is [System.Management.Automation.Language.AssignmentStatementAst] -and
        $statement.Left.Extent.Text -notin @('$Here', '$ErrorActionPreference')) { $gcpSettings += $statement.Extent.Text }
}
. ([ScriptBlock]::Create($gcpSettings -join "`n"))
. ([ScriptBlock]::Create($gcpFunctions -join "`n"))
. (Join-Path $GcpDir 'observe.ps1')
$ResultsDir = Join-Path $VmDir 'results'
$missing = @('Get-GcloudJson', 'Get-ServiceInfo', 'Get-SqlSummary', 'Get-RedisSummary', 'Get-GitRevision', 'Read-UsersFile',
    'Assert-EmptyLot', 'Get-LoadTestBuilds', 'Invoke-Verify', 'Invoke-Monitor', 'Invoke-Report', 'Get-EnvValue',
    'Get-StagesOfRun', 'ConvertTo-Seconds', 'Get-K6LogFile', 'Read-GeneratorSamples',
    'Get-RaceEnvLines', 'Format-RaceStart', 'ConvertTo-RaceAtMs', 'Get-RaceInfo', 'Invoke-RaceDbChecks', 'Complete-RaceReport') |
    Where-Object { -not (Get-Command $_ -CommandType Function -ErrorAction SilentlyContinue) }
if ($missing) { throw "gcp/run-load-test.ps1 no longer defines $($missing -join ', '): vm-load-test.ps1 reuses them and needs an update." }

# ---------------------------------------------------------------------------------------------------------------
# gcloud, the VM and the helper on it
# ---------------------------------------------------------------------------------------------------------------

function Invoke-GcloudLive([string[]]$GcloudArgs, [string]$Failure) {
    # A gcloud command that changes something, with its output shown; throws on a non-zero exit code.
    $ErrorActionPreference = 'Continue'
    & gcloud @GcloudArgs 2>&1 | ForEach-Object { Write-Host "  $_" }
    if ($LASTEXITCODE -ne 0) { throw $Failure }
}

function Get-Vm {
    $vm = Get-GcloudJson compute instances describe $VmName --zone $Zone
    if (-not $vm) { return $null }
    $ip = @($vm.networkInterfaces | ForEach-Object { @($_.accessConfigs) } | Where-Object { $_.natIP } | ForEach-Object { $_.natIP }) -join ','
    return [pscustomobject]@{ Status = $vm.status; Machine = ($vm.machineType -split '/')[-1]; ExternalIp = $ip; Created = $vm.creationTimestamp }
}

function Assert-VmRunning {
    $vm = Get-Vm
    if (-not $vm) { throw "VM $VmName not found in ${Zone}: $Cmd create" }
    if ($vm.Status -ne 'RUNNING') { throw "VM $VmName is $($vm.Status): $Cmd start" }
    return $vm
}

function Get-HelperCommand([string[]]$HelperArgs) {
    # vm-helper.sh travels on the SSH command line (base64, comment lines stripped): nothing is installed on the VM,
    # and every call runs the helper of this checkout. No quotes in the command (PowerShell, gcloud, PuTTY on Windows).
    if (-not $script:HelperB64) {
        $lines = [IO.File]::ReadAllText($HelperFile) -split "`r?`n" | Where-Object { $_.Trim() -and $_ -notmatch '^\s*#(?!!)' }
        $script:HelperB64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($lines -join "`n") + "`n"))
    }
    $command = "echo $script:HelperB64 | base64 -d | sh -s -- $($HelperArgs -join ' ')"
    if ($command.Length -gt 7500) { throw "The helper command is too long for Windows ($($command.Length) characters): shorten vm-helper.sh." }
    return $command
}

function Invoke-VmHelper([string[]]$HelperArgs, [switch]$Stream) {
    # One IAP SSH call running the helper. -Stream: output shown as it arrives, returns the exit code; otherwise
    # returns Code, Lines (stdout) and Errors (stderr). The code is the helper's own (its last line, lt-exit=N) when it
    # got that far: the local SSH client can crash after the remote command finished (exit code -1073741819 on
    # Windows), and then the last line can be lost too (seen twice: status complete up to mem_mb=, no lt-exit=). So
    # the last line each action prints on success also counts as success. Otherwise: the SSH client's code (255 =
    # SSH itself failed: connection, sign-in).
    $sshArgs = @('compute', 'ssh', $VmName, "--zone=$Zone", "--project=$ProjectId", '--tunnel-through-iap', '--quiet',
        "--command=$(Get-HelperCommand $HelperArgs)")
    $doneLine = @{ status = '^mem_mb='; warm = '^ready: '; prepare = '^prepared '; start = '^started '; finish = '^finished '
        abort = '^aborted '; clean = '^cleaned$' }[$HelperArgs[0]]
    $ErrorActionPreference = 'Continue'
    if ($Stream) {
        $previous = [Console]::OutputEncoding
        [Console]::OutputEncoding = [Text.Encoding]::UTF8
        $helperCode = $null
        $done = $false
        try {
            & gcloud @sshArgs 2>&1 | ForEach-Object {
                if ($_ -is [Management.Automation.ErrorRecord]) { Write-Host "  $_" -ForegroundColor DarkGray }
                elseif ("$_" -match '^lt-exit=(\d+)$') { $helperCode = [int]$Matches[1] }
                else { if ($doneLine -and "$_" -match $doneLine) { $done = $true }; Write-Host $_ }
            }
            $code = $LASTEXITCODE
        } finally { [Console]::OutputEncoding = $previous }
        if ($null -ne $helperCode) { return $helperCode }
        if ($done) { return 0 }
        return $code
    }
    $output = & gcloud @sshArgs 2>&1
    $code = $LASTEXITCODE
    $errors = @($output | Where-Object { $_ -is [Management.Automation.ErrorRecord] } | ForEach-Object { "$_" })
    $lines = @($output | Where-Object { $_ -isnot [Management.Automation.ErrorRecord] } | ForEach-Object { "$_" })
    $marker = $lines | Where-Object { $_ -match '^lt-exit=\d+$' } | Select-Object -Last 1
    if ($marker) {
        $code = [int]($marker -replace '^lt-exit=', '')
        $lines = @($lines | Where-Object { $_ -notmatch '^lt-exit=\d+$' })
    } elseif ($doneLine -and @($lines | Where-Object { $_ -match $doneLine }).Count) { $code = 0 }
    if ($code -ne 0 -and ($errors -join ' ') -match 'gcloud auth login|Reauthentication') { throw 'gcloud needs you to sign in again: gcloud auth login' }
    return [pscustomobject]@{ Code = $code; Errors = $errors; Lines = $lines }
}

function Get-RemoteStatus([int]$Tries = 3) {
    # The helper's status as an object (container = none | running | exited | ...). Throws when the VM cannot be asked:
    # reset, run and cleanup must not assume that nothing runs there. -Tries: attempts 10 s apart (read-only call).
    for ($try = 1; $true; $try++) {
        $r = Invoke-VmHelper @('status')
        if ($r.Code -eq 0 -and ($r.Lines -match '^container=')) { break }
        if ($try -ge $Tries) {
            $detail = (@($r.Lines) + @($r.Errors) | Select-Object -Last 3) -join ' | '
            throw "Cannot reach $VmName over IAP SSH (exit code $($r.Code)): $detail. If it keeps failing: gcloud auth login; for a newly created VM, once: gcloud compute ssh $VmName --zone=$Zone --tunnel-through-iap --project=$ProjectId --command=`"echo ok`""
        }
        Start-Sleep -Seconds 10
    }
    $o = [ordered]@{}
    foreach ($line in $r.Lines) { $i = $line.IndexOf('='); if ($i -gt 0) { $o[$line.Substring(0, $i)] = $line.Substring($i + 1).Trim() } }
    return [pscustomobject]$o
}

function Test-Busy($Status) { return $Status -and $Status.container -in @('running', 'created', 'restarting', 'paused') }

function Copy-ToVm([string]$LocalParent, [string]$Leaf) {
    # pscp through IAP; relative local paths (a Windows drive letter would look like an instance name to gcloud).
    Push-Location -LiteralPath $LocalParent
    try { Invoke-GcloudLive @('compute', 'scp', '--recurse', $Leaf, "${VmName}:lt/", "--zone=$Zone", "--project=$ProjectId", '--tunnel-through-iap', '--quiet') "Upload to $VmName failed." }
    finally { Pop-Location }
}

function Copy-FromVm([string]$RemotePath, [string]$LocalDir) {
    Push-Location -LiteralPath $LocalDir
    try { Invoke-GcloudLive @('compute', 'scp', '--recurse', "${VmName}:$RemotePath", '.', "--zone=$Zone", "--project=$ProjectId", '--tunnel-through-iap', '--quiet') "Download from $VmName failed." }
    finally { Pop-Location }
}

# ---------------------------------------------------------------------------------------------------------------
# Session state and guards
# ---------------------------------------------------------------------------------------------------------------

function Get-ActiveRun { if (Test-Path -LiteralPath $ActiveFile) { return (Get-Content -LiteralPath $ActiveFile -Raw | ConvertFrom-Json) } }

function Resolve-RunName {
    if ($Name) { return $Name }
    $active = Get-ActiveRun
    if ($active) { return $active.name }
    throw "$Action needs the NAME of a run (no active run on this machine)."
}

function ConvertFrom-UtcText([string]$Text) {
    # ISO times from Docker (nanoseconds) and from k6 / PowerShell; $null for none or Docker's zero time.
    if (-not $Text -or $Text -like '0001-*' -or $Text -eq '<no value>') { return $null }
    $t = $Text -replace '(\.\d{1,7})\d*', '$1'
    return [DateTimeOffset]::Parse($t, [Globalization.CultureInfo]::InvariantCulture).UtcDateTime
}

function Assert-NoOtherLoad {
    # One load test at a time: no k6 on this machine and no load-test Cloud Build (the gcp tool's own runs).
    if (Get-Process -Name k6 -ErrorAction SilentlyContinue) { throw 'k6 is running on this machine (another load test): let it finish first.' }
    $builds = @(Get-LoadTestBuilds -Ongoing)
    if ($builds.Count -gt 0) { throw "A load-test Cloud Build is running ($(($builds | ForEach-Object { $_.id }) -join ' ')): let it finish first." }
}

function Assert-RunFinished {
    # A reset deletes the load-test reservations: the last run's download and audit must come first.
    $active = Get-ActiveRun
    if ($active -and -not $Force) {
        throw "Run $($active.name) is not finished (results download and database audit): $Cmd collect $($active.name). A reset or cleanup now would remove its reservations before the audit (-Force does it anyway)."
    }
}

function Wait-VmQuiet($Status) {
    # $Status: the VM's status, or $null when the VM is not running. No k6 on the VM, and 60 s ($QuietSeconds, the
    # Cloud Run request timeout) after the last one ended, so no load-test request is still being processed.
    if (Test-Busy $Status) { throw "k6 is running on $VmName (run $($Status.run)): $Cmd attach, or stop it: $Cmd abort" }
    $times = @()
    if (Test-Path -LiteralPath $LastEndFile) { $times += ConvertFrom-UtcText (Get-Content -LiteralPath $LastEndFile -Raw).Trim() }
    if ($Status) { $times += ConvertFrom-UtcText $Status.finished_at }
    $last = $times | Where-Object { $_ } | Sort-Object -Descending | Select-Object -First 1
    if ($last) {
        $wait = [int][Math]::Ceiling(($last.AddSeconds($QuietSeconds) - (Get-Date).ToUniversalTime()).TotalSeconds)
        if ($wait -gt 0) { Write-Host "  waiting $wait s: requests of the last VM run may still be finishing on Cloud Run"; Start-Sleep -Seconds $wait }
    }
}

function Write-CostNote([string]$Machine) {
    $price = $UsdPerHour[$Machine]
    $text = if ($price) { ('about ${0:N2}/h' -f $price) } else { 'see README' }
    Write-Host "   $VmName costs $text while RUNNING (estimate); stopped: disk only. Stop it after the session: $Cmd stop" -ForegroundColor Yellow
}

# ---------------------------------------------------------------------------------------------------------------
# VM actions
# ---------------------------------------------------------------------------------------------------------------

function Invoke-Create {
    if (Get-Vm) { throw "$VmName already exists in ${Zone}: $Cmd status (start, stop, resize, delete)." }
    $fw = Get-GcloudJson compute firewall-rules describe $IapRule
    if (-not $fw) { throw "Firewall rule $IapRule not found: SSH to the VM needs tcp:22 from $IapRange on $Network (README, troubleshooting)." }
    if (($fw.network -split '/')[-1] -ne $Network -or $IapRange -notin @($fw.sourceRanges) -or $fw.disabled) {
        throw "Firewall rule $IapRule is not 'tcp:22 from $IapRange on $Network' (or it is disabled): README, troubleshooting."
    }
    if (@($fw.targetServiceAccounts).Count -gt 0 -and $fw.targetServiceAccounts) {
        throw "$IapRule applies only to service accounts and $VmName runs without one: README, troubleshooting."
    }
    $tags = @($fw.targetTags | Where-Object { $_ })
    $createArgs = @('compute', 'instances', 'create', $VmName, "--project=$ProjectId", "--zone=$Zone", "--machine-type=$MachineType",
        "--network=$Network", "--subnet=$Subnet", '--image-family=cos-stable', '--image-project=cos-cloud',
        '--boot-disk-size=20GB', '--boot-disk-type=pd-balanced', '--no-service-account', '--no-scopes',
        '--metadata=enable-oslogin=TRUE,enable-guest-attributes=TRUE',
        '--shielded-secure-boot', '--shielded-vtpm', '--shielded-integrity-monitoring', '--labels=purpose=load-test,app=parking')
    if ($tags.Count -gt 0) { $createArgs += "--tags=$($tags -join ',')" }
    Write-Host "== Creating $VmName`: $MachineType in $Zone, Container-Optimized OS, $Network/$Subnet, ephemeral external IP (outbound only)"
    Write-Host "   no service account; SSH only through IAP ($IapRule$(if ($tags.Count) { ", tags $($tags -join ',')" }))"
    Invoke-GcloudLive $createArgs 'gcloud compute instances create failed (see above): nothing was created, or check: gcloud compute instances list'
    Write-Host "== $VmName created. Next (the VM needs about a minute to boot):" -ForegroundColor Green
    Write-Host "   1. Once, interactively (accepts the host key): gcloud compute ssh $VmName --zone=$Zone --tunnel-through-iap --project=$ProjectId --command=`"echo ok`""
    Write-Host "   2. $Cmd start   (prepares the VM: sudo check, network tuning, k6 image)"
    Write-CostNote $MachineType
}

function Invoke-Start {
    $vm = Get-Vm
    if (-not $vm) { throw "VM $VmName not found in ${Zone}: $Cmd create" }
    if ($vm.Status -in @('TERMINATED', 'STOPPED', 'SUSPENDED')) {
        Write-Host "== Starting $VmName ($($vm.Machine))"
        Invoke-GcloudLive @('compute', 'instances', 'start', $VmName, "--zone=$Zone", "--project=$ProjectId", '--quiet') 'gcloud compute instances start failed (see above).'
    } elseif ($vm.Status -ne 'RUNNING') {
        throw "VM $VmName is $($vm.Status): wait a moment and run start again."
    }
    Write-Host "== Preparing $VmName over IAP SSH: sudo, network tuning, $K6Image"
    for ($try = 1; $true; $try++) {
        $code = Invoke-VmHelper @('warm') -Stream
        if ($code -eq 0) { break }
        if ($code -eq 5) { throw "The VM cannot pull $K6Image`: it needs outbound internet (its external IP, or Cloud NAT): README, troubleshooting." }
        if ($code -eq 7) { throw 'Your account has no sudo on the VM: it needs roles/compute.osAdminLogin (README, prerequisites).' }
        if ($try -ge 8) { throw "SSH to $VmName keeps failing (exit code $code). First SSH ever? Run once: gcloud compute ssh $VmName --zone=$Zone --tunnel-through-iap --project=$ProjectId --command=`"echo ok`"" }
        Write-Host "  not reachable yet (exit code $code; the VM may still be booting): retrying in 15 s"
        Start-Sleep -Seconds 15
    }
    Write-Host "== $VmName is ready for load tests" -ForegroundColor Green
    Write-CostNote (Get-Vm).Machine
}

function Invoke-Stop {
    $vm = Get-Vm
    if (-not $vm) { throw "VM $VmName not found in $Zone." }
    if ($vm.Status -ne 'RUNNING') { Write-Host "$VmName is already $($vm.Status)."; return }
    if (-not $Force) {
        $st = Get-RemoteStatus
        if (Test-Busy $st) { throw "k6 is running on $VmName (run $($st.run)): wait and collect it, or $Cmd abort (or stop -Force)." }
        if (Get-ActiveRun) { Write-Host "  note: run $((Get-ActiveRun).name) is not collected yet; its results stay on the VM disk: start, then collect" -ForegroundColor Yellow }
    }
    Write-Host "== Stopping $VmName"
    Invoke-GcloudLive @('compute', 'instances', 'stop', $VmName, "--zone=$Zone", "--project=$ProjectId", '--quiet') 'gcloud compute instances stop failed (see above).'
    Write-Host "== $VmName stopped: no vCPU or memory charge; its 20 GB disk is still billed (about `$2-3 a month). End of the project: $Cmd delete" -ForegroundColor Green
}

function Invoke-Delete {
    $vm = Get-Vm
    if (-not $vm) { Write-Host "VM $VmName does not exist in $Zone."; return }
    if ($vm.Status -eq 'RUNNING' -and -not $Force) {
        $st = Get-RemoteStatus
        if (Test-Busy $st) { throw "k6 is running on $VmName (run $($st.run)): wait and collect it, or $Cmd abort (or delete -Force)." }
    }
    if (Get-ActiveRun) { Write-Host "  note: run $((Get-ActiveRun).name) is not collected: its results on the VM are deleted with it" -ForegroundColor Yellow }
    if (-not $Force) {
        $answer = Read-Host "Type DELETE to delete VM $VmName and its disk (everything on it, test tokens included)"
        if ($answer -cne 'DELETE') { Write-Host 'Nothing deleted.'; return }
    }
    Invoke-GcloudLive @('compute', 'instances', 'delete', $VmName, "--zone=$Zone", "--project=$ProjectId", '--delete-disks=all', '--quiet') 'gcloud compute instances delete failed (see above).'
    Remove-Item -LiteralPath $ActiveFile -Force -ErrorAction SilentlyContinue
    Write-Host "== $VmName and its disk deleted: no further cost. A new one: $Cmd create" -ForegroundColor Green
}

function Invoke-Resize {
    $vm = Get-Vm
    if (-not $vm) { throw "VM $VmName not found in $Zone." }
    if ($vm.Machine -eq $MachineType) { Write-Host "$VmName is already $MachineType."; return }
    if ($vm.Status -ne 'TERMINATED') { throw "$VmName is $($vm.Status): the machine type changes only while it is stopped: $Cmd stop" }
    Write-Host "== $VmName`: $($vm.Machine) -> $MachineType"
    Invoke-GcloudLive @('compute', 'instances', 'set-machine-type', $VmName, "--machine-type=$MachineType", "--zone=$Zone", "--project=$ProjectId", '--quiet') 'gcloud compute instances set-machine-type failed (see above).'
    Write-Host "== Done. Next: $Cmd start" -ForegroundColor Green
    Write-CostNote $MachineType
}

function Invoke-Status {
    $vm = Get-Vm
    if (-not $vm) { Write-Host "== VM $VmName`: not found in $Zone (create it: $Cmd create)" }
    else {
        Write-Host "== VM $VmName ($Zone): $($vm.Status), $($vm.Machine), external IP $(if ($vm.ExternalIp) { "$($vm.ExternalIp) (outbound only)" } else { 'none' }), created $($vm.Created)"
        if ($vm.Status -eq 'RUNNING') {
            $st = Get-RemoteStatus
            $k6 = switch ($st.container) {
                'none' { 'no k6 container' }
                'running' { "RUNNING run $($st.run) since $($st.started_at)" }
                # No exit code here: the container's is that of its users.json cleanup, not k6's (collect reads k6's).
                default { "$($st.container) run $($st.run), finished $($st.finished_at): $Cmd collect $($st.run)" }
            }
            Write-Host "== k6 on the VM: $k6"
            Write-Host "   run folders on the VM: $(if ($st.runs) { $st.runs } else { 'none' }); k6 image: $($st.image); sudo: $($st.sudo); $($st.cpus) vCPUs, $($st.mem_mb) MB memory"
            Write-CostNote $vm.Machine
        }
    }
    $active = Get-ActiveRun
    Write-Host "== This machine: $(if ($active) { "active run $($active.name) (started $($active.started_utc), $($active.rate)/s for $($active.duration), $($active.vus) VUs): attach / collect" } else { 'no active run' })"
    if (Test-Path -LiteralPath $LastEndFile) { Write-Host "   last VM k6 run ended $((Get-Content -LiteralPath $LastEndFile -Raw).Trim())" }
}

# ---------------------------------------------------------------------------------------------------------------
# Test actions
# ---------------------------------------------------------------------------------------------------------------

function Invoke-GcpAction([string[]]$GcpArgs) {
    # The gcp tool's own action (reset, cleanup), unchanged, as a child process of the same PowerShell on this console:
    # its output and prompts (cleanup asks to type CLEANUP) go straight to the console; returns its exit code.
    $shell = (Get-Process -Id $PID).Path
    $p = Start-Process -FilePath $shell -ArgumentList (@('-NoProfile', '-File', "`"$GcpScript`"") + $GcpArgs) -NoNewWindow -PassThru
    $null = $p.Handle   # Windows PowerShell 5.1: keeps ExitCode readable once the process has ended
    $p.WaitForExit()
    return $p.ExitCode
}

function Invoke-VmReset {
    Assert-RunFinished
    $vm = Get-Vm
    $st = $null
    if ($vm -and $vm.Status -eq 'RUNNING') { $st = Get-RemoteStatus }
    Wait-VmQuiet $st
    $gcpArgs = @('reset')
    if ($MinInstances -ne '') { $gcpArgs += @('-MinInstances', $MinInstances) }
    Write-Host "== No k6 on ${VmName}: gcp/run-load-test.ps1 $($gcpArgs -join ' ')"
    $code = Invoke-GcpAction $gcpArgs
    if ($code -ne 0) { exit $code }
}

function Assert-VmRunReady([string]$What) {
    # The guards of run and race: a new NAME, no active run, seeded users, no other load, the VM running and idle with
    # the k6 image, an empty lot. Returns the seeded users, the VM, its status, the service and the generator line.
    if ($Name -notmatch '^[A-Za-z0-9._-]+$') { throw "$What needs a NAME of letters, digits, '.', '_' and '-', e.g.: $What vm-$What-1" }
    if (Test-Path (Join-Path $ResultsDir "$Name.env.txt")) { throw "vm-gcp/results/$Name.env.txt exists: choose another NAME." }
    $active = Get-ActiveRun
    if ($active) { throw "Run $($active.name) is still active: $Cmd attach / collect / abort first." }
    $seeded = Read-UsersFile
    if (-not $seeded) { throw 'No load-test users: .\infra\load-test\gcp\run-load-test.ps1 seed' }
    $vm = Assert-VmRunning
    Assert-NoOtherLoad
    $st = Get-RemoteStatus
    if ($st.container -ne 'none') { throw "The VM still holds k6 run $($st.run) ($($st.container)): $Cmd collect $($st.run), or abort." }
    if ($st.image -ne 'present') { throw "The k6 image is not on the VM yet: $Cmd start" }
    $svc = Get-ServiceInfo
    Assert-EmptyLot
    New-Item -ItemType Directory -Force $ResultsDir, $SessionDir | Out-Null
    return [pscustomobject]@{ Seeded = $seeded; Vm = $vm; Status = $st; Svc = $svc
        Generator = "vm name=$VmName machine=$($vm.Machine) zone=$Zone image=$K6Image cpus=$($st.cpus) memory_mb=$($st.mem_mb)" }
}

function Invoke-VmRun {
    $runSeconds = ConvertTo-Seconds $Duration
    if ($ConnectSeconds -lt 1) { throw '-ConnectSeconds must be at least 1 (every VU opens its connection in it).' }
    $ready = Assert-VmRunReady 'run'
    $out = Join-Path $ResultsDir $Name
    $svc = $ready.Svc; $vm = $ready.Vm; $st = $ready.Status; $seeded = $ready.Seeded
    $url = $svc.Url
    @(
        'target=gcp', 'script=sustained-load.js', "name=$Name", "started=$((Get-Date).ToUniversalTime().ToString('o'))",
        "git=$(Get-GitRevision)", 'k6=on Compute Engine VM (version below, after the run)', "base_url=$url",
        "cloud_run=revision=$($svc.Revision) cpu=$($svc.Cpu) memory=$($svc.Memory) concurrency=$($svc.Concurrency) min=$($svc.Min) max=$($svc.Max) cpu_throttling=$($svc.CpuThrottle) pool=$($svc.Env['DB_POOL_SIZE']) permits=$($svc.Env['PARKING_CONCURRENCY_RESERVATIONPERMITS_PERMITS'])",
        "cloud_sql=$(Get-SqlSummary)", "redis=$(Get-RedisSummary)",
        "users=$($seeded.Count) batch=$($seeded.Tag) tokens_expire=$($seeded.ExpiresAt)",
        "var RATE=$Rate", "var DURATION=$Duration", "var PRE_VUS=$Vus", "var MAX_VUS=$Vus", "var OPEN_SECONDS=$OpenSeconds", "var CONNECT_SECONDS=$ConnectSeconds",
        "load_generator=$($ready.Generator)"
    ) | Out-File -FilePath "$out.env.txt" -Encoding utf8

    Write-Host "== Test: $Name on $url"
    Write-Host ('   target {0:N0} requests/s for {1} after a {2} s connection initialization; {3} VUs; Cloud Run {4} (min {5}, max {6}); k6 on {7} ({8}, {9} vCPUs)' -f
        $Rate, $Duration, $ConnectSeconds, $Vus, $svc.Revision, $svc.Min, $svc.Max, $VmName, $vm.Machine, $st.cpus)
    Start-VmK6 $ready @('gcp/sustained-load.js', 'shared/sustained-load-workload.js') (Join-Path $GcpDir 'cloud-build\run-k6.sh') `
        @("RATE=$Rate", "DURATION=$Duration", "PRE_VUS=$Vus", "MAX_VUS=$Vus", "OPEN_SECONDS=$OpenSeconds", "CONNECT_SECONDS=$ConnectSeconds", "BASE_URL=$url") `
        @{ rate = $Rate; duration = $Duration; vus = $Vus }
}

function Invoke-VmRace {
    # The 8 PM race (gcp/race-test.js) with k6 on the VM: the guards, upload and detached k6 of run, with vm-gcp/run-race.sh
    # as the runner. collect then runs what the laptop race runs after k6 (Invoke-RaceDbChecks, Complete-RaceReport of
    # gcp/run-load-test.ps1): the same checks, files and report.
    $raceAtMs = if ($RaceAt) { ConvertTo-RaceAtMs $RaceAt } else { $null }
    $seededCount = (Read-UsersFile).Count
    if ($seededCount -and ($RaceUsers -lt 1 -or $RaceUsers -gt $seededCount)) { throw "-RaceUsers must be 1 to $seededCount (the seeded users)." }
    $ready = Assert-VmRunReady 'race'
    $out = Join-Path $ResultsDir $Name
    $url = $ready.Svc.Url
    (@(Get-RaceEnvLines $url $ready.Svc $ready.Seeded $raceAtMs) + @('k6=on Compute Engine VM (version below, after the run)', "load_generator=$($ready.Generator)")) |
        Out-File -FilePath "$out.env.txt" -Encoding utf8
    Write-Host "== Race: $Name on $url; Cloud Run $($ready.Svc.Revision) (min $($ready.Svc.Min), max $($ready.Svc.Max)); k6 on $VmName ($($ready.Vm.Machine))"
    Write-Host (Format-RaceStart $raceAtMs)
    $vars = @("BASE_URL=$url", "RACE_USERS=$RaceUsers")
    if ($raceAtMs) { $vars += "RACE_AT_MS=$raceAtMs" }
    Start-VmK6 $ready @('gcp/race-test.js', 'shared/sustained-load-workload.js') (Join-Path $VmDir 'run-race.sh') $vars @{ race_users = $RaceUsers; race_at_ms = $raceAtMs }
}

function Start-VmK6($Ready, [string[]]$Files, [string]$Runner, [string[]]$StartVars, [hashtable]$ActiveInfo) {
    # Stages $Files (paths under infra/load-test), the runner (LF line endings) and the tokens, uploads them to
    # ~/lt/NAME on the VM, marks the run active, starts k6 detached (vm-helper.sh start NAME RUNNER KEY=VALUE...), then
    # follows it and collects it.
    # The staged files mirror infra/load-test (gcp/ + shared/), so the script's import ../shared/... resolves on the VM,
    # exactly as on Cloud Build. The tokens leave this machine only inside this folder, deleted right after the upload.
    $loadTestDir = Split-Path -Parent $VmDir
    $runnerName = Split-Path $Runner -Leaf
    $stageRoot = Join-Path $SessionDir "stage-$Name"
    $stage = Join-Path $stageRoot $Name
    $prepared = $false
    $uploaded = $false
    try {
        if (Test-Path -LiteralPath $stageRoot) { Remove-Item -LiteralPath $stageRoot -Recurse -Force }
        foreach ($f in $Files) {
            $destination = Join-Path $stage $f
            New-Item -ItemType Directory -Force (Split-Path -Parent $destination) | Out-Null
            Copy-Item -LiteralPath (Join-Path $loadTestDir $f) -Destination $destination
        }
        $runnerText = [IO.File]::ReadAllText($Runner) -replace "`r`n", "`n"
        [IO.File]::WriteAllText((Join-Path $stage $runnerName), $runnerText, (New-Object Text.UTF8Encoding($false)))
        Copy-Item -LiteralPath $UsersFile -Destination (Join-Path $stage 'users.json')
        $r = Invoke-VmHelper @('prepare', $Name)
        if ($r.Code -ne 0) { throw "The VM refused the run: $((@($r.Lines) + @($r.Errors)) -join ' | ')" }
        $prepared = $true
        Write-Host "== Uploading the k6 scripts and the load-test tokens to $VmName`:~/lt/$Name (IAP SSH, folder mode 700)"
        Copy-ToVm $stageRoot $Name
        $uploaded = $true
    } finally {
        Remove-Item -LiteralPath $stageRoot -Recurse -Force -ErrorAction SilentlyContinue
        if (Test-Path -LiteralPath $stageRoot) { Write-Host "  could NOT delete the local staging copy $stageRoot (it holds the tokens): delete it by hand" -ForegroundColor Yellow }
        # A partial upload: no tokens left on the VM. Not after a refusal: what the VM holds then is not this run's.
        if ($prepared -and -not $uploaded) { $null = Invoke-VmHelper @('abort', $Name) }
    }
    $activeRun = [ordered]@{ name = $Name; vm = $VmName; machine = $Ready.Vm.Machine; zone = $Zone; started_utc = (Get-Date).ToUniversalTime().ToString('o') }
    foreach ($k in $ActiveInfo.Keys) { $activeRun[$k] = $ActiveInfo[$k] }
    [pscustomobject]$activeRun | ConvertTo-Json | Set-Content -LiteralPath $ActiveFile -Encoding utf8
    $r = Invoke-VmHelper (@('start', $Name, $runnerName) + $StartVars)
    # Whatever the SSH call reported, the container decides whether k6 started.
    try { $st = Get-RemoteStatus -Tries 4 }
    catch {
        throw "k6 may be running on $VmName, but its state could not be read ($($_.Exception.Message)). Check: $Cmd status, then $Cmd attach $Name (or $Cmd abort $Name)."
    }
    if ($st.run -ne $Name -or $st.container -eq 'none') {
        $null = Invoke-VmHelper @('abort', $Name)
        Remove-Item -LiteralPath $ActiveFile -Force -ErrorAction SilentlyContinue
        throw "k6 did not start on $VmName`: $((@($r.Lines) + @($r.Errors)) -join ' | ')"
    }
    Write-Host "== k6 started on $VmName, detached: closing this window or losing Wi-Fi does not stop it" -ForegroundColor Green
    if (Invoke-Attach $Name) { Invoke-Collect $Name }
}

function Invoke-Attach([string]$RunName) {
    # Follows k6's console output on the VM until the container stops; reconnects after a lost connection (up to about
    # 5 minutes). Returns $true when k6 has finished, $false otherwise (k6 keeps running on the VM).
    Write-Host "== Following k6 on $VmName (run $RunName). Ctrl+C only stops following; reconnect: $Cmd attach $RunName"
    $tail = 'all'; $failures = 0; $finished = $false
    try {
        while ($true) {
            try { $st = Get-RemoteStatus }
            catch {
                if ($_.Exception.Message -match 'sign in again') { throw }
                $failures++
                if ($failures -gt 20) { throw "No connection to $VmName for several minutes; k6 keeps running there. Later: $Cmd attach $RunName" }
                Write-Host "  connection lost; retrying in 15 s (k6 keeps running on the VM)" -ForegroundColor Yellow
                Start-Sleep -Seconds 15
                continue
            }
            $failures = 0
            if ($st.container -ne 'none' -and $st.run -ne $RunName) { throw "The VM runs another k6 run ($($st.run)), not $RunName." }
            if (-not (Test-Busy $st)) { $finished = $true; break }
            # Returns when k6 ends (the container stops) or when the connection drops: the next status tells which.
            $null = Invoke-VmHelper @('logs', $tail) -Stream
            $tail = '5'
        }
    } finally {
        if (-not $finished) { Write-Host "k6 keeps running on $VmName. Reconnect: $Cmd attach $RunName (afterwards it collects the results)" -ForegroundColor Yellow }
    }
    if ($st.container -eq 'none') { Write-Host "== No k6 container for $RunName on $VmName (already collected or aborted)" }
    else { Write-Host "== k6 finished on $VmName (its exit code comes with the results)" }
    return $true
}

function Get-GeneratorInfo([string]$Out) {
    # The VM recorded in env.txt (load_generator=vm name=... machine=... zone=...), or $null for runs from elsewhere.
    $line = Get-EnvValue "$Out.env.txt" 'load_generator'
    if ("$line" -notmatch '^vm ') { return $null }
    $o = @{}
    foreach ($kv in ($line -split ' ' | Select-Object -Skip 1)) { $i = $kv.IndexOf('='); if ($i -gt 0) { $o[$kv.Substring(0, $i)] = $kv.Substring($i + 1) } }
    return [pscustomobject]@{ Name = $o['name']; Machine = $o['machine']; Zone = $o['zone']; Cpus = $o['cpus']
        Label = "Compute Engine VM $($o['name']) ($($o['machine']), $($o['zone']))" }
}

function Invoke-Collect([string]$RunName) {
    # Results download (once), then what the gcp run does after k6: audit, Cloud Monitoring wait, monitoring, report;
    # plus the capacity assessment. Safe to run again: finished steps are not repeated (the report is).
    $script:Name = $RunName
    $out = Join-Path $ResultsDir $RunName
    if (-not (Test-Path "$out.env.txt")) { throw "vm-gcp/results/$RunName.env.txt not found: runs are started with $Cmd run." }
    New-Item -ItemType Directory -Force $SessionDir | Out-Null
    $gen = Get-GeneratorInfo $out
    if ($null -eq (Get-EnvValue "$out.env.txt" 'k6_exit_code')) {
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
            # A sustained run's files (run-k6.sh), or a race's (run-race.sh: json, txt, window.txt).
            $pattern = "^$([regex]::Escape($RunName))\.(json|txt|k6\.log|generator\.csv|k6api\.ndjson|dashboard\.html|window\.txt)$"
            $files = @(Get-ChildItem -LiteralPath $download -Recurse -File | Where-Object { $_.Name -match $pattern })
            $windowFile = $files | Where-Object { $_.Name -eq "$RunName.window.txt" } | Select-Object -First 1
            if (-not $windowFile) { throw "No $RunName.window.txt on $VmName`: k6 did not complete. The files stay on the VM ($Cmd status); abort deletes them." }
            foreach ($f in $files) { if ($f.Name -ne $windowFile.Name) { Copy-Item -LiteralPath $f.FullName -Destination (Join-Path $ResultsDir $f.Name) -Force } }
            $w = @{}
            foreach ($line in Get-Content -LiteralPath $windowFile.FullName) { $i = $line.IndexOf('='); if ($i -gt 0) { $w[$line.Substring(0, $i)] = $line.Substring($i + 1) } }
            $code = if ("$($w['k6_exit_code'])" -match '^\d+$') { [int]$w['k6_exit_code'] } else { -1 }
            @("run_started=$($w['run_started'])", "run_ended=$($w['run_ended'])", "k6_exit_code=$code",
                "k6=$($w['k6_version']) on $(if ($gen) { $gen.Label } else { "Compute Engine VM $VmName" })") | Out-File -FilePath "$out.env.txt" -Encoding utf8 -Append
            Set-Content -LiteralPath $LastEndFile -Value $w['run_ended'] -Encoding ascii
        } finally {
            Remove-Item -LiteralPath $download -Recurse -Force -ErrorAction SilentlyContinue
        }
        $f = Invoke-VmHelper @('finish', $RunName)
        if ($f.Code -eq 0) { Write-Host "  deleted ~/lt/$RunName and the k6 container on $VmName" }
        else { Write-Host "  could NOT delete ~/lt/$RunName on $VmName ($((@($f.Lines) + @($f.Errors)) -join ' | ')): $Cmd cleanup, or delete the VM" -ForegroundColor Yellow }
    } else {
        Write-Host "== $RunName is already downloaded: finishing the remaining steps"
    }
    $code = "$(Get-EnvValue "$out.env.txt" 'k6_exit_code')"
    if ((Get-EnvValue "$out.env.txt" 'script') -eq 'race-test.js') { Complete-VmRace $RunName $code; return }
    if (-not (Test-Path "$out.json")) { throw "k6 wrote no summary (exit code $code): see vm-gcp/results/$RunName.k6.log" }
    if ($code -ne '0' -and $code -ne '99' -and -not ("$(Get-Content -LiteralPath (Get-K6LogFile $out) -Raw -ErrorAction SilentlyContinue)" -match 'window-start=')) {
        throw "k6 stopped before the measured window (exit code $code): nothing was measured. See vm-gcp/results/$RunName.k6.log"
    }
    try {
        if (-not (Test-Path "$out.audit.txt")) { Invoke-Verify "$out.audit.txt" -Quiet }
        $active = Get-ActiveRun
        if ($active -and $active.name -eq $RunName) { Remove-Item -LiteralPath $ActiveFile -Force }   # audited: reset may follow
        $ended = ConvertFrom-UtcText (Get-EnvValue "$out.env.txt" 'run_ended')
        if (-not $ended) { $ended = (Get-Date).ToUniversalTime() }
        $wait = [int]($ended.AddSeconds($MonitoringDelaySeconds) - (Get-Date).ToUniversalTime()).TotalSeconds
        if ($wait -gt 0) {
            Write-Host "== Waiting $wait s for Cloud Monitoring to ingest the run (Ctrl+C is safe: $Cmd collect $RunName finishes later)"
            Start-Sleep -Seconds $wait
        }
        Invoke-Monitor -Quiet
        Invoke-VmReport $RunName
    } catch {
        Write-Host "The k6 results of $RunName are saved; a later step failed:" -ForegroundColor Yellow
        Write-Host "  $($_.Exception.Message)" -ForegroundColor Yellow
        Write-Host "  Finish it (read-only, nothing is reset): $Cmd collect $RunName   (or verify / monitor / report $RunName)" -ForegroundColor Yellow
        throw
    }
    Write-Host "== Next benchmark: $Cmd reset, then $Cmd run <new NAME>. End of session: $Cmd cleanup, then $Cmd stop"
}

function Complete-VmRace([string]$RunName, [string]$Code) {
    # After the download: what the laptop race does after k6 (gcp/run-load-test.ps1). The active-run mark goes only after
    # the database and Redis checks, which need the lot as the race left it: until then reset refuses.
    $out = Join-Path $ResultsDir $RunName
    $active = Get-ActiveRun
    if (-not (Test-Path "$out.json") -or -not (Get-RaceInfo $out).Date) {
        # The race did not start (setup refused it: see the .txt): nothing was reserved, nothing to check.
        if ($active -and $active.name -eq $RunName) { Remove-Item -LiteralPath $ActiveFile -Force }
        throw "The race $RunName did not start (k6 exit code $Code): see vm-gcp/results/$RunName.txt. Use a new NAME next time."
    }
    try {
        Invoke-RaceDbChecks $out
        if ($active -and $active.name -eq $RunName) { Remove-Item -LiteralPath $ActiveFile -Force }   # checked: reset may follow
        Complete-RaceReport $out
    } catch {
        Write-Host "The k6 results of $RunName are saved; a later step failed:" -ForegroundColor Yellow
        Write-Host "  $($_.Exception.Message)" -ForegroundColor Yellow
        Write-Host "  Finish it (read-only, nothing is reset): $Cmd collect $RunName" -ForegroundColor Yellow
        throw
    }
    Write-Host "== The lot is full now: show the board in the UI if you like (README), then $Cmd reset before the next test. End of session: $Cmd cleanup, then $Cmd stop"
}

function Invoke-Abort {
    $vm = Get-Vm
    if (-not $vm -or $vm.Status -ne 'RUNNING') { Write-Host "VM $VmName is not running: no k6 can run there."; return }
    $st = Get-RemoteStatus
    $active = Get-ActiveRun
    $runName = if ($Name) { $Name } elseif ($st.container -ne 'none') { $st.run } elseif ($active) { $active.name } else { '' }
    if (-not $runName) { Write-Host 'No k6 run on the VM and no active run.'; return }
    if (-not $Force) {
        $answer = Read-Host "Type ABORT to stop k6 run $runName on $VmName and delete its folder and tokens there (its results are discarded)"
        if ($answer -cne 'ABORT') { Write-Host 'Nothing done.'; return }
    }
    $r = Invoke-VmHelper @('abort', $runName)
    if ($r.Code -ne 0) { throw "Abort on $VmName failed: $((@($r.Lines) + @($r.Errors)) -join ' | ')" }
    New-Item -ItemType Directory -Force $SessionDir | Out-Null
    Set-Content -LiteralPath $LastEndFile -Value (Get-Date).ToUniversalTime().ToString('o') -Encoding ascii
    if ($active -and $active.name -eq $runName) { Remove-Item -LiteralPath $ActiveFile -Force }
    Write-Host "== $runName stopped; its folder and tokens on $VmName are deleted. vm-gcp/results/$runName.env.txt stays (no k6 results): use a new NAME next time." -ForegroundColor Green
    Write-Host '   Requests already sent may finish on Cloud Run within 60 s: reset waits for that.'
}

function Invoke-VmCleanup {
    Assert-RunFinished
    $vm = Get-Vm
    if ($vm -and $vm.Status -eq 'RUNNING') {
        $st = Get-RemoteStatus
        Wait-VmQuiet $st
        $r = Invoke-VmHelper @('clean')
        if ($r.Code -ne 0) { throw "Could not clean $VmName`: $((@($r.Lines) + @($r.Errors)) -join ' | ')" }
        Write-Host "== $VmName`: run folders and the k6 container removed"
    } else {
        Wait-VmQuiet $null
        if ($vm) { Write-Host "  $VmName is $($vm.Status): files of an interrupted run would stay on its disk until start + cleanup, or delete" }
    }
    Get-ChildItem -LiteralPath $SessionDir -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -like 'stage-*' -or $_.Name -like 'download-*' } |
        ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force }
    $gcpArgs = @('cleanup')
    if ($Force) { $gcpArgs += '-Force' }
    Write-Host "== gcp/run-load-test.ps1 $($gcpArgs -join ' ') (every load-test user, reservation and token; minimum instances back to 1)"
    $code = Invoke-GcpAction $gcpArgs
    if ($vm -and $vm.Status -eq 'RUNNING') { Write-CostNote $vm.Machine }
    if ($code -ne 0) { exit $code }
}

# ---------------------------------------------------------------------------------------------------------------
# Report: the gcp report (unchanged) with this generator's labels, and the VM capacity assessment
# ---------------------------------------------------------------------------------------------------------------

function Invoke-VmReport([string]$RunName) {
    $script:Name = $RunName
    $out = Join-Path $ResultsDir $RunName
    Invoke-Report 6>$null   # the gcp report and diagnostics; its console copy (Write-Host) is replaced by the labelled one
    $gen = Get-GeneratorInfo $out
    $label = if ($gen) { $gen.Label } else { $null }
    foreach ($file in "$out.report.txt", "$out.diagnostics.txt") {
        if (-not (Test-Path -LiteralPath $file)) { continue }
        $text = [IO.File]::ReadAllText($file).Replace('gcp/results/', 'vm-gcp/results/').Replace('(run-load-test.ps1 verify ', '(vm-load-test.ps1 verify ').Replace('(run-load-test.ps1 monitor ', '(vm-load-test.ps1 monitor ')
        if ($label) {
            $text = $text.Replace("load from k6 on the tester's machine", "load from k6 on $label").Replace('cloud build: not used (k6 on this machine)', "load generator: k6 on $label")
        }
        [IO.File]::WriteAllText($file, $text, (New-Object Text.UTF8Encoding($true)))
    }
    Write-CapacityReport $out
    Get-Content -LiteralPath "$out.report.txt" | ForEach-Object { Write-Host $_ }
    Write-Host ''
    Get-Content -LiteralPath "$out.capacity.txt" | ForEach-Object { Write-Host $_ }
    Write-Host ''
    Write-Host "Results: $ResultsDir"
    foreach ($f in "report.txt", "capacity.txt", "diagnostics.txt", "monitoring.txt", "audit.txt", "k6.log", "timeseries.csv", "dashboard.html") {
        if (Test-Path -LiteralPath "$out.$f") { Write-Host "  $RunName.$f" }
    }
}

function Write-CapacityReport([string]$Out) {
    # Is the VM itself a bottleneck? Its CPU, memory and network against the 70% headroom target, then k6's VUs, drops
    # and unanswered requests per stage, and Cloud Run's own latency, to tell apart: load generator, network,
    # insufficient VUs, backend. Machine-type advice only from measurements. Writes NAME.capacity.txt.
    $run = Split-Path $Out -Leaf
    $vm = Get-GeneratorInfo $Out
    $rate = [double](Get-EnvValue "$Out.env.txt" 'var RATE')
    $duration = ConvertTo-Seconds (Get-EnvValue "$Out.env.txt" 'var DURATION')
    $pool = [double](Get-EnvValue "$Out.env.txt" 'var PRE_VUS')
    $T = $CapacityTarget
    $stat = {
        param($values)
        $v = @($values | Where-Object { $null -ne $_ })
        if ($v.Count -eq 0) { return $null }
        $m = $v | Measure-Object -Average -Maximum
        return [pscustomobject]@{ Avg = $m.Average; Max = $m.Maximum }
    }
    $stages = @()
    try { $stages = @(Get-StagesOfRun $Out) } catch { }
    $j = (Get-Content -LiteralPath "$Out.json" -Raw | ConvertFrom-Json).metrics

    # A. The load generator, every 5 s: CPU and memory from the connect phase to the end of the drain (the VM must
    # cope with all of it); network and TCP over the measured window, as in the diagnostics (k6 closing its
    # connections after the run would count as resets).
    $all = @(Read-GeneratorSamples "$Out.generator.csv")
    $inRange = { param($fromMs, $toMs) if ($fromMs) { @($all | Where-Object { $_.time_ms -ge $fromMs - 5000 -and $_.time_ms -le $toMs + 5000 }) } else { $all } }
    $gen = & $inRange ($stages | Measure-Object FromMs -Minimum).Minimum ($stages | Measure-Object ToMs -Maximum).Maximum
    $win = & $inRange ($stages | Where-Object { $_.Name -eq 'open' } | Select-Object -First 1).FromMs ($stages | Where-Object { $_.Name -in 'open', 'steady' } | Measure-Object ToMs -Maximum).Maximum
    $cpus = ($gen | Where-Object { $_.cpus } | Select-Object -First 1).cpus
    $deltas = {
        # Per 5-s interval: k6 CPU (% of the vCPUs), Mbit/s in and out, % of TCP segments retransmitted.
        param($rows)
        $d = @{ K6 = @(); Rx = @(); Tx = @(); Rt = @() }
        for ($i = 1; $i -lt $rows.Count; $i++) {
            $a = $rows[$i - 1]; $b = $rows[$i]
            $dt = ($b.time_ms - $a.time_ms) / 1000.0
            if ($dt -le 0) { continue }
            if ($cpus -and $null -ne $a.k6_cpu_s -and $null -ne $b.k6_cpu_s -and $b.k6_cpu_s -ge $a.k6_cpu_s) { $d.K6 += 100 * ($b.k6_cpu_s - $a.k6_cpu_s) / $dt / $cpus }
            if ($null -ne $a.net_rx_bytes -and $b.net_rx_bytes -ge $a.net_rx_bytes) { $d.Rx += 8 * ($b.net_rx_bytes - $a.net_rx_bytes) / $dt / 1e6 }
            if ($null -ne $a.net_tx_bytes -and $b.net_tx_bytes -ge $a.net_tx_bytes) { $d.Tx += 8 * ($b.net_tx_bytes - $a.net_tx_bytes) / $dt / 1e6 }
            $segments = $b.tcp_out_segs - $a.tcp_out_segs
            if ($segments -gt 0) { $d.Rt += 100 * ($b.tcp_retrans_segs - $a.tcp_retrans_segs) / $segments }
        }
        return $d
    }
    $wholeRun = & $deltas $gen
    $window = & $deltas $win
    $k6 = & $stat $wholeRun.K6
    $mcpu = & $stat ($gen | ForEach-Object { $_.machine_cpu_pct })
    $mem = & $stat ($gen | ForEach-Object { $_.machine_mem_used_pct })
    $k6mem = & $stat ($gen | ForEach-Object { $_.k6_mem_mb })
    $rxs = & $stat $window.Rx; $txs = & $stat $window.Tx; $rts = & $stat $window.Rt
    $fails = 0; $resets = 0
    if ($win.Count -ge 2) { $fails = $win[-1].tcp_conn_failures - $win[0].tcp_conn_failures; $resets = $win[-1].tcp_resets - $win[0].tcp_resets }
    # Compute Engine network bandwidth docs: 2 Gbps per vCPU, 7 Gbps in all to addresses outside the VPC (*.run.app).
    $linkMbps = if ($vm -and $cpus) { [Math]::Min(2000 * $cpus, 7000) } else { ($gen | Where-Object { $_.link_mbps } | Select-Object -Last 1).link_mbps }

    # B. k6: VUs, drops, unanswered requests and latency per stage (NAME.timeseries.csv, written by the report).
    $series = if (Test-Path "$Out.timeseries.csv") { @(Import-Csv -LiteralPath "$Out.timeseries.csv") } else { @() }
    $byStage = @(foreach ($stageName in 'connect', 'open', 'steady', 'drain') {
            $r = @($series | Where-Object { $_.stage -eq $stageName })
            if ($r.Count -eq 0) { continue }
            $lat = @($r | Where-Object { "$($_.avg_ms)" -ne '' } | ForEach-Object { [double]$_.avg_ms })
            [pscustomobject]@{
                Stage = $stageName
                VusMax = ($r | ForEach-Object { [double]$_.vus } | Measure-Object -Maximum).Maximum
                Dropped = ($r | ForEach-Object { [double]$_.dropped } | Measure-Object -Sum).Sum
                NoResponse = ($r | ForEach-Object { [double]$_.no_response } | Measure-Object -Sum).Sum
                AvgMs = $(if ($lat.Count) { ($lat | Measure-Object -Average).Average } else { $null })
            }
        })
    $it = $j.iteration_duration

    # C. Cloud Run's own latency and concurrency (Cloud Monitoring, tested revision).
    $server = $null
    $concLimit = 200
    if ("$(Get-EnvValue "$Out.env.txt" 'cloud_run')" -match 'concurrency=(\d+)') { $concLimit = [int]$Matches[1] }
    if (Test-Path "$Out.monitoring.csv") {
        $tested = ''
        if ("$(Get-EnvValue "$Out.env.txt" 'cloud_run')" -match 'revision=(\S+)') { $tested = $Matches[1] }
        $mon = @(Import-Csv -LiteralPath "$Out.monitoring.csv" | Where-Object { $_.metric -like 'run_*' -and $_.revision -eq $tested })
        $peak = {
            param($metric, $pattern, $exclude)
            $v = @($mon | Where-Object { $_.metric -eq $metric -and $_.stages -match $pattern -and (-not $exclude -or $_.stages -notmatch $exclude) } | ForEach-Object { [double]$_.value })
            if ($v.Count -eq 0) { return $null }
            return ($v | Measure-Object -Maximum).Maximum
        }
        $server = [pscustomobject]@{
            OpenP95 = & $peak 'run_p95' 'open \d+s' ''; OpenP99 = & $peak 'run_p99' 'open \d+s' ''
            SteadyP95 = & $peak 'run_p95' 'steady \d+s' 'open \d+s'; SteadyP99 = & $peak 'run_p99' 'steady \d+s' 'open \d+s'
            ConcP99 = & $peak 'run_conc_p99' '(open|steady) \d+s' ''
        }
    }
    $capacityAnswers = if ($j.capacity) { [double]$j.capacity.count } else { 0 }

    # D. Classification.
    $genOver = @()
    if ($k6 -and $k6.Max -ge $T) { $genOver += ('k6 CPU {0:N0}%' -f $k6.Max) }
    if ($mcpu -and $mcpu.Max -ge $T) { $genOver += ('machine CPU {0:N0}%' -f $mcpu.Max) }
    if ($mem -and $mem.Max -ge $T) { $genOver += ('memory {0:N0}%' -f $mem.Max) }
    $noAnswer = ($byStage | Where-Object { $_.Stage -in 'open', 'steady' } | Measure-Object NoResponse -Sum).Sum
    $net = @()
    if ($rts -and $rts.Avg -ge 1) { $net += ('TCP retransmissions {0:N2}% of segments on average' -f $rts.Avg) }
    if ($noAnswer -gt 0) { $net += ('{0:N0} window requests without an answer (timeouts or network errors)' -f $noAnswer) }
    if ($fails -gt 0) { $net += "$fails TCP connection failures" }
    $full = { param($s) $pool -gt 0 -and $s.VusMax -ge 0.98 * $pool }
    $vuShort = @($byStage | Where-Object { $_.Dropped -gt 0 -and (& $full $_) })
    $dropFree = @($byStage | Where-Object { $_.Dropped -gt 0 -and -not (& $full $_) })
    $slow = @()
    if ($server) {
        if ($server.OpenP95 -gt 1000) { $slow += ('opening minute p95 {0:N0} ms' -f $server.OpenP95) }
        if ($server.OpenP99 -gt 2000) { $slow += ('opening minute p99 {0:N0} ms' -f $server.OpenP99) }
        if ($server.SteadyP95 -gt 1000) { $slow += ('steady minutes p95 {0:N0} ms' -f $server.SteadyP95) }
        if ($server.SteadyP99 -gt 2000) { $slow += ('steady minutes p99 {0:N0} ms' -f $server.SteadyP99) }
        if ($server.ConcP99 -ge 0.95 * $concLimit) { $slow += ('concurrency p99 {0:N0} of {1} per instance' -f $server.ConcP99, $concLimit) }
    }
    if ($capacityAnswers -gt 0) { $slow += ('capacity answers (503/429): {0:N0}' -f $capacityAnswers) }

    # One table row: label, average, peak (number format, unit), target, result.
    $row = {
        param($label, $s, $f, $unit, $target, $result)
        $avg = if ($s) { ("{0:$f}" -f $s.Avg) + $unit } else { 'n/a' }
        $max = if ($s) { ("{0:$f}" -f $s.Max) + $unit } else { 'n/a' }
        return ('  {0,-34} {1,9} {2,9} {3,7}  {4}' -f $label, $avg, $max, $target, $result)
    }
    $ok = { param($s) if (-not $s) { 'n/a' } elseif ($s.Max -ge $T) { 'AT TARGET LIMIT' } else { 'OK' } }
    $share = ''
    if ($linkMbps -and $txs -and $rxs) {
        $share = 'peak {0:N2}% of {1:N0} Mbit/s{2}' -f (100 * [Math]::Max($txs.Max, $rxs.Max) / $linkMbps), $linkMbps, $(if ($vm) { ' (documented egress limit)' } else { ' (link)' })
    }
    $lines = @(
        "VM CAPACITY ASSESSMENT: $run",
        '==============================================================================',
        "  Load generator  : $(if ($vm) { "$($vm.Label), $cpus vCPUs" } else { "not a VM run (k6 elsewhere, $cpus logical CPUs): machine-type advice does not apply" })",
        ('  Test            : {0:N0} requests/s for {1} s, {2:N0} pre-allocated VUs (= maximum)' -f $rate, $duration, $pool),
        "  Headroom target : CPU and memory below $T% (5-s peaks, connect phase to drain)",
        '',
        'A. Load generator resources',
        ('  {0,-34} {1,9} {2,9} {3,7}  {4}' -f '', 'average', 'peak', 'target', 'result'),
        (& $row "k6 CPU (% of $cpus vCPUs)" $k6 'N0' '%' "<$T%" (& $ok $k6)),
        (& $row 'machine CPU' $mcpu 'N0' '%' "<$T%" (& $ok $mcpu)),
        (& $row 'machine memory' $mem 'N0' '%' "<$T%" (& $ok $mem)),
        (& $row 'k6 memory (MB)' $k6mem 'N0' '' '' ''),
        (& $row 'network in, window (Mbit/s)' $rxs 'N1' '' '' ''),
        (& $row 'network out, window (Mbit/s)' $txs 'N1' '' '' $share),
        (& $row 'TCP retransmitted, window (% segs)' $rts 'N2' '%' '<1%' $(if (-not $rts) { 'n/a' } elseif ($rts.Avg -ge 1) { 'HIGH' } else { 'OK' })),
        "  TCP connection failures / resets, window: $fails / $resets",
        '',
        'B. k6 execution')
    if ($it) {
        $lines += ('  iteration duration (one request per iteration, whole run): avg {0:N0} ms, med {1:N0}, p95 {2:N0}, p99 {3:N0}, max {4:N0}' -f $it.avg, $it.med, $it.'p(95)', $it.'p(99)', $it.max)
    }
    $lines += ('  {0,-9} {1,9} {2,8} {3,9} {4,10} {5,12}' -f 'stage', 'VUs peak', 'of pool', 'dropped', 'no answer', 'avg latency')
    foreach ($s in $byStage) {
        $lines += ('  {0,-9} {1,9:N0} {2,7:N0}% {3,9:N0} {4,10:N0} {5,12}' -f $s.Stage, $s.VusMax, $(if ($pool -gt 0) { 100 * $s.VusMax / $pool } else { 0 }), $s.Dropped, $s.NoResponse,
            $(if ($null -ne $s.AvgMs) { '{0:N0} ms' -f $s.AvgMs } else { '-' }))
    }
    if ($byStage.Count -eq 0) { $lines += '  (no time series: run report first)' }
    $open = $byStage | Where-Object { $_.Stage -eq 'open' } | Select-Object -First 1
    if ($open -and $null -ne $open.AvgMs) {
        $lines += ("  Little's law, open stage: {0:N0}/s x {1:N2} s average latency = about {2:N0} VUs busy on average (pool {3:N0}; peaks need more)" -f $rate, ($open.AvgMs / 1000), ($rate * $open.AvgMs / 1000), $pool)
    }
    $lines += ''
    $lines += 'C. Cloud Run, server side (Cloud Monitoring, 1-minute points of the tested revision)'
    if ($server) {
        $f = { param($v) if ($null -ne $v) { '{0:N0} ms' -f $v } else { 'n/a' } }
        $lines += ('  opening minute: p95 {0}, p99 {1}; steady minutes (worst): p95 {2}, p99 {3}' -f (& $f $server.OpenP95), (& $f $server.OpenP99), (& $f $server.SteadyP95), (& $f $server.SteadyP99))
        $lines += ('  concurrency p99 (worst window minute): {0} of {1} per instance; capacity answers (503/429): {2:N0}' -f $(if ($null -ne $server.ConcP99) { '{0:N0}' -f $server.ConcP99 } else { 'n/a' }), $concLimit, $capacityAnswers)
    } else {
        $lines += "  not available: no $run.monitoring.csv ($Cmd monitor $run)"
    }
    $lines += ''
    $lines += 'D. Classification'
    $lines += "  Load generator : $(if ($genOver) { "AT THE $T% TARGET ($($genOver -join ', '))" } elseif ($k6 -or $mcpu -or $mem) { "NOT a bottleneck (CPU and memory peaks below $T%)" } else { 'not assessed (no generator samples)' })"
    $lines += "  Network        : $(if ($net) { "ISSUES: $($net -join '; ')" } else { 'OK (retransmissions below 1%, every window request answered, no connection failures)' })"
    $lines += "  VUs            : $(if ($vuShort) { 'INSUFFICIENT in ' + (($vuShort | ForEach-Object { '{0} ({1:N0} dropped, all {2:N0} VUs busy)' -f $_.Stage, $_.Dropped, $pool }) -join ', ') } elseif ($dropFree) { 'free VUs, yet iterations dropped: k6 could not start them on time' } else { 'sufficient (no dropped iterations)' })"
    $lines += "  Backend        : $(if (-not $server) { if ($capacityAnswers -gt 0) { "capacity answers: $capacityAnswers (no monitoring data)" } else { 'not assessed (no monitoring data)' } } elseif ($slow) { "SLOW: $($slow -join '; ')" } else { 'OK (server p95 below 1 s, p99 below 2 s, concurrency below the limit, no capacity answers)' })"
    if ($vuShort -or $dropFree) {
        $cause = if ($dropFree -and $genOver) { 'the load generator could not start iterations on time (CPU or memory at the target)' }
        elseif ($vuShort -and $slow -and $genOver) { "backend latency kept every VU waiting (Little's law: rate x latency > VUs), while the load generator was also at its target: confirm with a run that has generator headroom" }
        elseif ($vuShort -and $slow) { "backend latency kept every VU waiting (Little's law: rate x latency > VUs); not the load generator" }
        elseif ($vuShort -and $genOver) { 'VUs exhausted while the VM was at its target: generator and VU pool' }
        elseif ($vuShort -and $net) { 'VUs held by slow or lost network round trips' }
        elseif ($vuShort) { 'the VU pool is too small for the measured response times' }
        else { 'k6 scheduling, with free VUs (see A)' }
        $lines += "  Dropped        : $cause"
    }
    $lines += ''
    $lines += 'E. Recommendation (from these measurements only)'
    if ($vm) {
        if ($genOver) {
            if ($vm.Machine -eq 'n2-standard-4') { $lines += "  - The VM is at its $T% target ($($genOver -join ', ')): upgrade, then rerun the same test: $Cmd stop; $Cmd resize -MachineType n2-standard-8; $Cmd start" }
            else { $lines += "  - The VM is at its $T% target even as $($vm.Machine): lower -Vus, or split the load over two VMs (README, limitations)." }
        } else {
            $lines += "  - Keep $($vm.Machine): the VM is not the bottleneck. Upgrade only when section A shows CPU or memory at or above $T%."
        }
    }
    if ($net) {
        $where = if ($vm) { 'from inside GCP: check the VM zone and' } else { "on this generator's own connection: run from the VM, or" }
        $lines += "  - Network problems $where rerun before drawing conclusions (compare k6 latency with section C)."
    }
    if ($vuShort -and -not $genOver) {
        if ($pool -lt 4000) { $lines += "  - Same test with -Vus 4000: drops gone and latency within the thresholds = the VU pool was the limit; latency or 429/503 instead = the backend (an application decision, not the load generator)." }
        else { $lines += "  - $([int]$pool) VUs are still exhausted: the backend's latency limits that stage, not the load generator." }
    }
    if ($slow -and -not $vuShort) { $lines += '  - Backend latency or capacity is visible in section C: an application finding, not a load-generator one.' }
    if (-not ($genOver -or $net -or $vuShort -or $dropFree -or $slow)) { $lines += '  - Nothing limited this run: the load generator, network, VUs and backend all kept up.' }
    $lines | Out-File -FilePath "$Out.capacity.txt" -Encoding utf8
}

# ---------------------------------------------------------------------------------------------------------------

if ($Action -ne 'reset' -and $MinInstances -ne '') { throw '-MinInstances belongs to reset.' }
switch ($Action) {
    'create' { Invoke-Create }
    'start' { Invoke-Start }
    'stop' { Invoke-Stop }
    'delete' { Invoke-Delete }
    'resize' { Invoke-Resize }
    'status' { Invoke-Status }
    'reset' { Invoke-VmReset }
    'run' { Invoke-VmRun }
    'race' { Invoke-VmRace }
    'attach' { $runName = Resolve-RunName; if (Invoke-Attach $runName) { Invoke-Collect $runName } }
    'collect' { Invoke-Collect (Resolve-RunName) }
    'abort' { Invoke-Abort }
    'report' {
        if (-not $Name) { throw 'report needs the NAME of a run.' }
        $reportEnv = Join-Path $ResultsDir "$Name.env.txt"
        if ((Test-Path $reportEnv) -and (Get-EnvValue $reportEnv 'script') -eq 'race-test.js') { Complete-RaceReport (Join-Path $ResultsDir $Name) } else { Invoke-VmReport $Name }
    }
    'monitor' { if (-not $Name) { throw 'monitor needs the NAME of a run.' }; Invoke-Monitor }
    'verify' { $file = ''; if ($Name) { $file = Join-Path $ResultsDir "$Name.audit.txt" }; Invoke-Verify $file }
    'cleanup' { Invoke-VmCleanup }
}
