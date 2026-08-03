$ErrorActionPreference = "Stop"
$projectDir = Split-Path -Parent $PSScriptRoot

if (-not (Get-Command node -ErrorAction SilentlyContinue) -or -not (Get-Command npm -ErrorAction SilentlyContinue)) {
  throw "Node.js 20.19 ou plus récent est requis."
}

Push-Location $projectDir
try {
  npm install
  npm run check:server
  npm run dist:win
  Start-Process explorer.exe (Join-Path $projectDir "release")
}
finally {
  Pop-Location
}
