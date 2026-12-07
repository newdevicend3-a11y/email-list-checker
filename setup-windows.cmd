@echo off
REM Double-click this file to set up the Mail Checker on Windows.
REM It runs scripts\setup.ps1 with the execution policy bypassed for this call only.
setlocal
cd /d "%~dp0"

REM Make sure a .env exists even if the .env.example dotfile was lost in transit.
if not exist ".env" (
  if exist ".env.example" (
    copy /y ".env.example" ".env" >nul
    echo Created .env from .env.example
  ) else (
    > ".env" echo # Mail Checker - local configuration
    >> ".env" echo DATABASE_URL=
    >> ".env" echo TELEGRAM_BOT_TOKEN=
    >> ".env" echo TELEGRAM_CHAT_ID=
    >> ".env" echo APP_PASSWORD=
    echo Created a fresh .env ^(the .env.example template was not found - that is fine^)
  )
)

where powershell >nul 2>nul
if errorlevel 1 (
  echo PowerShell was not found on this computer.
  pause
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\setup.ps1" %*
if errorlevel 1 (
  echo.
  echo Setup reported an error. Read the messages above.
  pause
  exit /b 1
)
endlocal
