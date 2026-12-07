@echo off
REM Double-click to diagnose a local installation.
setlocal
cd /d "%~dp0"
echo ============================================================
echo  Mail Checker - installation check
echo ============================================================
echo.
echo [1/4] Node.js
node -v || goto :failed
call npm -v || goto :failed
echo.
echo [2/4] Project files
if exist "package.json" (echo   OK  package.json) else (echo   MISSING package.json & goto :failed)
if exist ".env" (echo   OK  .env) else (echo   MISSING .env - run setup-windows.cmd first & goto :failed)
if exist "node_modules" (echo   OK  node_modules) else (echo   MISSING node_modules - run setup-windows.cmd first & goto :failed)
echo.
echo [3/4] Database connection (reads DATABASE_URL from .env)
call node scripts\init-db.mjs || goto :failed
echo.
echo [4/4] Tables
call npx drizzle-kit push --force || goto :failed
echo.
echo ============================================================
echo  Everything looks good.
echo.
echo  Start the tool by typing EXACTLY this, with nothing after it:
echo.
echo      npm run dev
echo.
echo  Do not add an arrow or a URL to the command.
echo  Then open  http://localhost:3000  in your browser.
echo ============================================================
pause
exit /b 0

:failed
echo.
echo Something above needs attention. Fix it, then run this file again.
pause
exit /b 1
