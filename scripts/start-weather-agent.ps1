param(
  [string]$BaseUrl = "",
  [string]$Model = "",
  [int]$Port = 8080,
  [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if (-not [string]::IsNullOrWhiteSpace($BaseUrl)) {
  $env:LLM_BASE_URL = $BaseUrl
}

if (-not [string]::IsNullOrWhiteSpace($Model)) {
  $env:LLM_MODEL = $Model
}

$env:SERVER_PORT = "$Port"

$jar = Join-Path $root "target\weather-agent-1.0.0.jar"

Get-CimInstance Win32_Process -Filter "name = 'java.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -and $_.CommandLine.Contains($jar) } |
  ForEach-Object {
    Write-Host "Stopping existing Weather Agent process: $($_.ProcessId)"
    Stop-Process -Id $_.ProcessId -Force
  }

if (-not (Test-Path "node_modules\playwright")) {
  Write-Host "Installing Node weather tool dependencies..."
  npm.cmd install
}

if (-not $SkipBuild) {
  Write-Host "Packaging Spring Boot application..."
  mvn.cmd -q -DskipTests package
  if ($LASTEXITCODE -ne 0) {
    throw "Maven package failed with exit code $LASTEXITCODE."
  }
}

if (-not (Test-Path $jar)) {
  throw "Jar not found: $jar. Please run mvn.cmd -DskipTests package first."
}

$logDir = Join-Path $root "logs"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$stdout = Join-Path $logDir "weather-agent.out.log"
$stderr = Join-Path $logDir "weather-agent.err.log"

Write-Host "Starting Weather Agent: http://localhost:$Port"
if (-not [string]::IsNullOrWhiteSpace($Model)) {
  Write-Host "Override model: $Model"
}
if (-not [string]::IsNullOrWhiteSpace($BaseUrl)) {
  Write-Host "Override base URL: $BaseUrl"
}

$process = Start-Process `
  -FilePath "java" `
  -ArgumentList "-jar", $jar `
  -WorkingDirectory $root `
  -RedirectStandardOutput $stdout `
  -RedirectStandardError $stderr `
  -WindowStyle Hidden `
  -PassThru

Start-Sleep -Seconds 5
if ($process.HasExited) {
  $errorText = if (Test-Path $stderr) { Get-Content $stderr -Raw } else { "" }
  throw "Weather Agent failed to start. Error log: $stderr`n$errorText"
}

Write-Host "Started. Log: $stdout"
Start-Process "http://localhost:$Port"
