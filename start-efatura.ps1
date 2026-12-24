param(
  [switch]$NoOpen
)

$ErrorActionPreference = "Stop"
$projectRoot = $PSScriptRoot
$appUrl = "http://127.0.0.1:8787/"
$stateUrl = "http://127.0.0.1:8787/api/health"

# Sağlık adresi üzerinden mevcut sunucunun hazır olup olmadığını kontrol eder.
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
    if (-not $env:DATABASE_URL -and -not (Test-Path -LiteralPath (Join-Path $projectRoot ".env") -PathType Leaf)) {
      throw "Veritabani ayarlari eksik. .env.example dosyasini .env olarak kopyalayin ve README.md icindeki yerel kurulum adimlarini izleyin."
    }
    if (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) {
      throw "Node.js bulunamadi. Node.js 24 kurup yeniden deneyin."
    }
    if (-not (Test-Path -LiteralPath (Join-Path $projectRoot "node_modules\pg\package.json") -PathType Leaf)) {
      throw "Uygulama paketleri eksik. Proje klasorunde npm ci komutunu calistirin."
    }
    $node = (Get-Command node.exe -ErrorAction Stop).Source
    $logDirectory = Join-Path $projectRoot "data"
    New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
    $errorLog = Join-Path $logDirectory "startup-error.log"
    $outputLog = Join-Path $logDirectory "startup.log"
    $serverProcess = Start-Process -FilePath $node -ArgumentList @("server.mjs") -WorkingDirectory $projectRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput $outputLog -RedirectStandardError $errorLog

    # Sunucu açılırken veritabanı bağlantısının hazır olmasını bekle.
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
