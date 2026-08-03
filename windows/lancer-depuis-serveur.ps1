$ErrorActionPreference = "Stop"

$portable = Get-ChildItem -Path $PSScriptRoot -Filter "Suivi-AO-*-portable.exe" |
  Sort-Object LastWriteTimeUtc -Descending |
  Select-Object -First 1

if (-not $portable) {
  Add-Type -AssemblyName PresentationFramework
  [System.Windows.MessageBox]::Show(
    "Aucun exécutable portable Suivi AO n'a été trouvé dans le dossier du serveur.",
    "Suivi AO",
    "OK",
    "Error"
  ) | Out-Null
  exit 1
}

$localDir = Join-Path $env:LOCALAPPDATA "SuiviAO"
$localExe = Join-Path $localDir "Suivi-AO.exe"
$stateFile = Join-Path $localDir "source-version.txt"
$sourceState = "{0}|{1}|{2}" -f $portable.Name, $portable.Length, $portable.LastWriteTimeUtc.Ticks
$currentState = if (Test-Path $stateFile) { Get-Content $stateFile -Raw } else { "" }

New-Item -ItemType Directory -Force -Path $localDir | Out-Null

if (-not (Test-Path $localExe) -or $currentState.Trim() -ne $sourceState) {
  $temporaryExe = Join-Path $localDir "Suivi-AO.update.exe"
  Copy-Item $portable.FullName $temporaryExe -Force
  Move-Item $temporaryExe $localExe -Force
  Set-Content -Path $stateFile -Value $sourceState -Encoding UTF8
}

Start-Process $localExe
