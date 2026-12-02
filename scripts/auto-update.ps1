param(
    [string]$ManifestUrl = 'https://github.com/bananaishere/Kaspa-CellCloud-Storage-Node/releases/latest/download/update.json',
    [int]$CurrentBuild = 0,
    [switch]$Install,
    [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'Programs\CellCloud Node'),
    [string]$StateDir = (Join-Path $env:LOCALAPPDATA 'CellCloudNode')
)
$ErrorActionPreference = 'Stop'
$updateDir = Join-Path $StateDir 'updates'
$logFile = Join-Path $updateDir 'auto-update.log'
New-Item -ItemType Directory -Force $updateDir | Out-Null
function Log([string]$text) {
    $line = (Get-Date).ToUniversalTime().ToString('o') + ' ' + $text
    Add-Content -LiteralPath $logFile -Value $line -Encoding utf8
    Write-Output $line
}
$node = Join-Path $InstallDir 'runtime\node.exe'
$checker = Join-Path $InstallDir 'app\scripts\update-check.mjs'
if (!(Test-Path -LiteralPath $node)) { throw "Node runtime not found: $node" }
if (!(Test-Path -LiteralPath $checker)) { throw "Update checker not found: $checker" }

if ($CurrentBuild -le 0) {
    $buildFile = Join-Path $InstallDir 'build.json'
    if (Test-Path -LiteralPath $buildFile) {
        $CurrentBuild = [int](Get-Content -LiteralPath $buildFile -Raw | ConvertFrom-Json).build
    }
}
if ($CurrentBuild -le 0) { throw 'Could not determine the installed build.' }

Log "checking updates for build $CurrentBuild"
$raw = & $node $checker --manifest $ManifestUrl --current-build $CurrentBuild --download --dir $updateDir 2>&1
$code = $LASTEXITCODE
$text = ($raw | Out-String).Trim()
Log $text
if ($code -ne 0) { throw 'Update check failed.' }
$report = $text | ConvertFrom-Json
if ($report.update -ne $true) {
    Log 'already up to date'
    exit 0
}
Log ("update available: " + $report.release)
if (!$Install) {
    Log 'preview only; run with -Install to apply'
    exit 0
}

$installer = $report.downloaded.file
if (!(Test-Path -LiteralPath $installer)) { throw "Downloaded installer not found: $installer" }

$knownGood = Join-Path $updateDir ("known-good-" + $CurrentBuild + ".exe")
if (!(Test-Path -LiteralPath $knownGood)) {
    try {
        Log "saving known-good installer for build $CurrentBuild"
        & $node (Join-Path $InstallDir 'app\scripts\update-download.mjs') --build $CurrentBuild --dir $updateDir | Out-Null
        if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $knownGood)) { throw 'download failed' }
    } catch {
        Log "known-good installer unavailable: $($_.Exception.Message)"
    }
}

function Stop-CellCloud {
    Get-Process CellCloudNode -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Get-CimInstance Win32_Process | Where-Object {
        ($_.Name -in @('node.exe', 'caddy.exe')) -and
        ($_.CommandLine -like "*$InstallDir*" -or $_.CommandLine -like '*cellcloud-start*' -or $_.CommandLine -like '*operator.mjs start*')
    } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Seconds 3
}

function Start-CellCloud {
    Start-Process -FilePath (Join-Path $InstallDir 'CellCloudNode.exe') -ArgumentList '--start' | Out-Null
}

function Wait-ForNode([int]$timeoutSeconds = 60) {
    for ($i = 0; $i -lt $timeoutSeconds / 2; $i++) {
        Start-Sleep -Seconds 2
        if (Get-NetTCPConnection -State Listen -LocalPort 8080 -ErrorAction SilentlyContinue) { return $true }
    }
    return $false
}

function InstalledBuild {
    $file = Join-Path $InstallDir 'build.json'
    if (!(Test-Path -LiteralPath $file)) { return 0 }
    return [int](Get-Content -LiteralPath $file -Raw | ConvertFrom-Json).build
}

function Install-Package([string]$file, [string]$label) {
    Log "installing $label"
    $process = Start-Process -FilePath $file -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/CLOSEAPPLICATIONS' -Wait -PassThru
    if ($process.ExitCode -ne 0) { throw "Installer failed with exit $($process.ExitCode)." }
}

Log 'stopping CellCloud app, node and proxy'
Stop-CellCloud

try {
    Install-Package $installer $report.release
} catch {
    Log "install failed: $($_.Exception.Message); starting the previous app"
    Start-CellCloud | Out-Null
    throw
}

Start-Sleep -Seconds 2
Log 'starting updated app'
Start-CellCloud
$healthy = Wait-ForNode 60
$runningBuild = InstalledBuild
if ($healthy -and $runningBuild -eq $report.build) {
    Log "update complete; build $runningBuild is listening on 8080"
    exit 0
}

Log "update health check failed (build=$runningBuild, listening=$healthy)"
if (Test-Path -LiteralPath $knownGood) {
    Log "rolling back to build $CurrentBuild"
    Stop-CellCloud
    try {
        Install-Package $knownGood ("rollback build " + $CurrentBuild)
        Start-Sleep -Seconds 2
        Start-CellCloud
        if (Wait-ForNode 60) {
            Log "rollback complete; build $CurrentBuild is listening on 8080"
            exit 0
        }
    } catch {
        Log "rollback failed: $($_.Exception.Message)"
    }
} else {
    Log 'no known-good installer available for rollback'
}
Log 'manual intervention required'
throw 'Update did not become healthy.'

