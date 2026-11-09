param(
  [switch]$NoOpen
)

$ErrorActionPreference = "Stop"
$projectRoot = $PSScriptRoot
$appUrl = "http://127.0.0.1:8787/"
$stateUrl = "http://127.0.0.1:8787/api/state"

function Test-EfaturaServer {
  try {
    $response = Invoke-RestMethod -Uri $stateUrl -TimeoutSec 2
    return $null -ne $response.state
  } catch {
    return $false
  }
}

try {
  if (-not (Test-EfaturaServer)) {
    $node = (Get-Command node.exe -ErrorAction Stop).Source
    Start-Process -FilePath $node -ArgumentList @("server.mjs") -WorkingDirectory $projectRoot -WindowStyle Hidden

    $ready = $false
    for ($attempt = 0; $attempt -lt 30; $attempt += 1) {
      Start-Sleep -Milliseconds 500
      if (Test-EfaturaServer) {
        $ready = $true
        break
      }
    }
    if (-not $ready) {
      throw "Uygulama 15 saniye icinde baslatilamadi."
    }
  }

  if (-not $NoOpen) {
    Start-Process $appUrl
  }
  Write-Output $appUrl
} catch {
  Add-Type -AssemblyName PresentationFramework
  [System.Windows.MessageBox]::Show(
    "e-Arsiv uygulamasi acilamadi.`n`n$($_.Exception.Message)",
    "e-Arsiv Toplu Fatura"
  ) | Out-Null
  exit 1
}
