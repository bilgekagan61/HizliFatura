param(
  [switch]$NoOpen
)

$ErrorActionPreference = "Stop"
$projectRoot = $PSScriptRoot
$appUrl = "http://127.0.0.1:8787/"
$stateUrl = "http://127.0.0.1:8787/api/health"

function Test-EfaturaServer {
  try {
    $response = Invoke-RestMethod -Uri $stateUrl -TimeoutSec 5
    return $response.ok -eq $true
  } catch {
    return $false
  }
}

try {
  if (-not (Test-EfaturaServer)) {
    $node = (Get-Command node.exe -ErrorAction Stop).Source
    $logDirectory = Join-Path $projectRoot "data"
    New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
    $errorLog = Join-Path $logDirectory "startup-error.log"
    $outputLog = Join-Path $logDirectory "startup.log"
    $serverProcess = Start-Process -FilePath $node -ArgumentList @("server.mjs") -WorkingDirectory $projectRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput $outputLog -RedirectStandardError $errorLog

    $ready = $false
    $waitTimer = [System.Diagnostics.Stopwatch]::StartNew()
    Write-Output "HizliFatura baslatiliyor; veritabani baglantisi bekleniyor..."
    while ($waitTimer.Elapsed.TotalSeconds -lt 120) {
      if (Test-EfaturaServer) {
        $ready = $true
        break
      }
      if ($serverProcess.HasExited) {
        throw "Sunucu kapandi. Hata ayrintilari: $errorLog"
      }
      Start-Sleep -Milliseconds 500
    }
    if (-not $ready) {
      throw "Uygulama 120 saniye icinde hazir olmadi. Gunlukler: $outputLog ve $errorLog"
    }
  }

  if (-not $NoOpen) {
    Start-Process $appUrl
  }
  Write-Output $appUrl
} catch {
  Write-Host "HizliFatura acilamadi: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
