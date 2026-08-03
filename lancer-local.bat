@echo off
cd /d "%~dp0"
where node >nul 2>nul || (
  echo Node.js 20 ou plus recent est requis.
  pause
  exit /b 1
)
if not exist node_modules npm install
start "" http://127.0.0.1:5173
npm run dev
