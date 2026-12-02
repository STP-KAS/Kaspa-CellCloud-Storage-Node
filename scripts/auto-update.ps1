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

Log 'stopping CellCloud app, node and proxy'
Get-Process CellCloudNode -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process | Where-Object {
    ($_.Name -in @('node.exe', 'caddy.exe')) -and
    ($_.CommandLine -like "*$InstallDir*" -or $_.CommandLine -like '*cellcloud-start*' -or $_.CommandLine -like '*operator.mjs start*')
} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 3

Log "installing $($report.release)"
$process = Start-Process -FilePath $installer -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/CLOSEAPPLICATIONS' -Wait -PassThru
if ($process.ExitCode -ne 0) {
    Log "installer failed with exit $($process.ExitCode); starting the previous app"
    Start-Process -FilePath (Join-Path $InstallDir 'CellCloudNode.exe') | Out-Null
    throw "Installer failed with exit $($process.ExitCode)."
}

Start-Sleep -Seconds 2
Log 'starting updated app'
Start-Process -FilePath (Join-Path $InstallDir 'CellCloudNode.exe') -ArgumentList '--start' | Out-Null
Start-Sleep -Seconds 12

$listening = Get-NetTCPConnection -State Listen -LocalPort 8080 -ErrorAction SilentlyContinue
if (!$listening) {
    Log 'warning: node did not start on 8080 after the update; check the app'
} else {
    Log 'update complete; node is listening on 8080'
}
