param(
    [string]$Config = 'round-cycle.json',
    [string]$TaskName = 'CellCloud Round Cycle',
    [ValidateSet('MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN')] [string]$Day = 'MON',
    [string]$Time = '09:00',
    [switch]$Register
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$node = (Get-Command node.exe).Source
$configPath = if ([IO.Path]::IsPathRooted($Config)) { $Config } else { Join-Path $root $Config }
if (!(Test-Path -LiteralPath $configPath)) { throw "Round-cycle config not found: $configPath" }
$scriptPath = Join-Path $root 'scripts/round-cycle.mjs'
$logPath = Join-Path $root '.local/round-cycle.log'
$wrapper = Join-Path $root '.local/round-cycle-run.cmd'
New-Item -ItemType Directory -Force (Split-Path $logPath) | Out-Null
$lines = @(
    '@echo off',
    "cd /d `"$root`"",
    "`"$node`" `"$scriptPath`" --config `"$configPath`" >> `"$logPath`" 2>&1"
)
Set-Content -LiteralPath $wrapper -Encoding ascii -Value $lines
Write-Output "Wrapper: $wrapper"
Write-Output "Log:     $logPath"
$create = "schtasks /Create /TN `"$TaskName`" /TR `"`"$wrapper`"`" /SC WEEKLY /D $Day /ST $Time /F"
if (!$Register) {
    Write-Output 'Preview only. Run again with -Register to create the task:'
    Write-Output $create
    exit 0
}
& schtasks.exe /Create /TN $TaskName /TR "`"$wrapper`"" /SC WEEKLY /D $Day /ST $Time /F
if ($LASTEXITCODE -ne 0) { throw 'Could not register the scheduled task.' }
Write-Output "Registered '$TaskName' every $Day at $Time. It only writes round files; it never sends funds."
