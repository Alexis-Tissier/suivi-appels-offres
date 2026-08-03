$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "Node.js 20 ou plus récent est requis."
  exit 1
}
if (-not (Test-Path "node_modules")) { npm install }
Start-Process "http://127.0.0.1:5173"
npm run dev
