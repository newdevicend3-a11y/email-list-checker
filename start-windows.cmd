@echo off
REM Double-click to start the app on Windows, then open http://localhost:3000
setlocal
cd /d "%~dp0"

if not exist "node_modules" (
  echo Dependencies are missing. Run setup-windows.cmd first.
  pause
  exit /b 1
)
if not exist ".env" (
  echo .env is missing. Run setup-windows.cmd first.
  pause
  exit /b 1
)

echo Starting Mail Checker.
echo.
echo   * The server runs in THIS window - keep it open.
echo   * Your browser will open http://localhost:3000 automatically.
echo   * Press Ctrl+C here to stop the server.
echo.
start "" http://localhost:3000
call npm run dev
echo.
echo The server stopped. If this was unexpected, run check-windows.cmd for a diagnosis.
pause
