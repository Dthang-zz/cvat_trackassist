param(
    [string]$Clip = "S01",
    [string]$Person = "TV1"
)

$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$Python = Join-Path $Root ".venv\Scripts\python.exe"
$Trackassist = Join-Path $Root ".venv\Scripts\trackassist.exe"
$Run = Join-Path $Root "runs\$Clip"

if ($Clip -ne "S01") {
    throw "This reproducible launcher currently fetches SVMOT seq_23_morning into S01."
}
if (!(Test-Path -LiteralPath $Python) -or !(Test-Path -LiteralPath $Trackassist)) {
    throw "Create .venv and install the project plus requirements-track.txt first."
}

function Invoke-Checked([string]$Program, [string[]]$Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "Command failed ($LASTEXITCODE): $Program $($Arguments -join ' ')"
    }
}

$Images = @(Get-ChildItem -LiteralPath (Join-Path $Run "images") -Filter "*.jpg" -ErrorAction SilentlyContinue)
if (!(Test-Path -LiteralPath (Join-Path $Run "gt.json")) -or $Images.Count -ne 50) {
    Invoke-Checked $Python @((Join-Path $Root "scripts\fetch_svmot_sample.py"), "--clip", $Clip, "--out", $Run)
}
if (!(Test-Path -LiteralPath (Join-Path $Run "raw.json"))) {
    Invoke-Checked $Trackassist @("track", $Clip)
}
if (!(Test-Path -LiteralPath (Join-Path $Run "pre.xml"))) {
    Invoke-Checked $Trackassist @("refine", $Clip)
}
if (!(Test-Path -LiteralPath (Join-Path $Run "review.csv"))) {
    Invoke-Checked $Trackassist @("qc", $Clip)
}

# Scoped machine evaluation merges this clip into results/machine.csv and keeps
# results from other clips intact.
Invoke-Checked $Trackassist @("eval", "--machine", "--clip", $Clip)

$TaskRegistryPath = Join-Path $Run "cvat_tasks.json"
$TaskRegistry = if (Test-Path -LiteralPath $TaskRegistryPath) {
    Get-Content -LiteralPath $TaskRegistryPath -Raw | ConvertFrom-Json
} else { [pscustomobject]@{} }
foreach ($Condition in @("baseline", "pilot")) {
    $Name = "N1-02A_${Clip}_${Condition}_${Person}"
    if ($null -ne $TaskRegistry.PSObject.Properties[$Name]) {
        Write-Host "CVAT task already registered: $Name"
    } else {
        Invoke-Checked $Trackassist @("cvat", "push", "--clip", $Clip, "--condition", $Condition, "--person", $Person)
        $TaskRegistry = Get-Content -LiteralPath $TaskRegistryPath -Raw | ConvertFrom-Json
    }
}
Invoke-Checked $Python @((Join-Path $Root "scripts\summarize_svmot_pilot.py"))
Write-Host "Ready. Annotate baseline first, then pilot; use the timer and same guideline for both."
