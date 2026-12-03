<#
.SYNOPSIS
    Read-only: prints the live Cloud SQL configuration of parking-db (Video 04, step sql-config).

.DESCRIPTION
    One `gcloud sql instances describe` call; nothing is changed. vCPU and memory are decoded from the custom tier name
    (db-custom-<vCPUs>-<memory MB>), which is how Cloud SQL encodes them, and printed as such.
#>
param(
    [string]$ProjectId = 'parking-project-demo-2026',
    [string]$Instance = 'parking-db'
)
$ErrorActionPreference = 'Continue'
Write-Host "== gcloud sql instances describe $Instance --project $ProjectId (read-only)"
$raw = & gcloud sql instances describe $Instance --project $ProjectId --format=json 2>$null
if ($LASTEXITCODE -ne 0 -or -not $raw) { Write-Host "describe failed (exit code $LASTEXITCODE)"; exit 1 }
$sql = ($raw -join "`n") | ConvertFrom-Json
$s = $sql.settings
$tier = "$($s.tier)"
$cpu = '-'; $memory = '-'
if ($tier -match '^db-custom-(\d+)-(\d+)$') {
    $cpu = "$($Matches[1]) vCPU"
    $memory = '{0:0.##} GB ({1} MB)' -f ([int]$Matches[2] / 1024), $Matches[2]
}
$flags = @($s.databaseFlags | Where-Object { $_ } | ForEach-Object { "$($_.name)=$($_.value)" }) -join ', '
$rows = [ordered]@{
    'Instance'          = "$($sql.name) ($($sql.state))"
    'Edition'           = "$($s.edition)"
    'Machine tier'      = $tier
    'vCPU'              = "$cpu (from the tier name)"
    'Memory'            = "$memory (from the tier name)"
    'max_connections'   = $(if ($flags) { $flags } else { '(no flags)' })
    'Database version'  = "$($sql.databaseVersion)"
    'Disk'              = "$($s.dataDiskSizeGb) GB $($s.dataDiskType)"
    'Availability'      = "$($s.availabilityType), zone $($sql.gceZone)"
}
foreach ($k in $rows.Keys) { Write-Host ('  {0,-18}: {1}' -f $k, $rows[$k]) }
exit 0
