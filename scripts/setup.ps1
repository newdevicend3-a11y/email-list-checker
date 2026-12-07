# ============================================================================
#  Mail Checker — Windows setup (PowerShell 5.1+)
#
#  Run this from the project folder (the one that contains package.json):
#     powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
#  or simply double-click  setup-windows.cmd  in the project root.
#
#  What it does:
#   1. checks Node.js
#   2. installs npm dependencies
#   3. creates .env, asks for your PostgreSQL password once, writes DATABASE_URL
#   4. finds PostgreSQL 18/17/16/15/14, starts the service if it is stopped
#   5. creates the database (no createdb/psql on PATH needed)
#   6. creates the tables with drizzle-kit
#
#  Options:
#    -PgPassword "secret"   skip the password prompt
#    -PgUser postgres  -PgHost 127.0.0.1  -PgPort 5432  -DbName mail_checker
#    -SkipInstall           do not run npm install
#    -NoPush                skip drizzle-kit push
# ============================================================================
param(
  [string]$PgPassword,
  [string]$PgUser = "postgres",
  [string]$PgHost = "127.0.0.1",
  [int]$PgPort = 5432,
  [string]$DbName = "mail_checker",
  [switch]$SkipInstall,
  [switch]$NoPush
)

$ErrorActionPreference = "Stop"

function Step($text) { Write-Host "`n> $text" -ForegroundColor Green }
function Ok($text) { Write-Host "  OK  $text" -ForegroundColor DarkGreen }
function Warn($text) { Write-Host "  !   $text" -ForegroundColor Yellow }
function Pause-IfInteractive {
  if ($Host.Name -eq "ConsoleHost" -and -not $env:CI) {
    Read-Host "Press Enter to close" | Out-Null
  }
}
function Fail($text) {
  Write-Host "`n  x  $text" -ForegroundColor Red
  Write-Host ""
  Pause-IfInteractive
  exit 1
}

# ---------------------------------------------------------------- project folder
if (-not (Test-Path "package.json")) {
  Fail @"
This window is not inside the project folder.

Open the folder that contains package.json (in File Explorer: open the
mail-checker folder, click the address bar, type  powershell  and press Enter),
then run:

    powershell -ExecutionPolicy Bypass -File scripts\setup.ps1

Tip to find it:  Get-ChildItem -Path $HOME -Recurse -Depth 3 -Filter package.json -ErrorAction SilentlyContinue
"@
}
$projectPath = (Get-Location).Path
Write-Host "Project folder: $projectPath" -ForegroundColor Cyan

# ---------------------------------------------------------------------- Node.js
Step "Checking Node.js"
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Fail "Node.js is not installed. Download the Node 22 LTS .msi from https://nodejs.org, install it, close this window, reopen PowerShell and run setup again."
}
$nodeVersion = (& node -p "process.versions.node").Trim()
$parts = $nodeVersion.Split(".")
if ([int]$parts[0] -lt 20 -or ([int]$parts[0] -eq 20 -and [int]$parts[1] -lt 9)) {
  Fail "Node $nodeVersion is too old. Install Node 22 LTS (needs >= 20.9) from https://nodejs.org and re-run setup."
}
Ok "Node $nodeVersion"

# ----------------------------------------------------------------- dependencies
if (-not $SkipInstall) {
  Step "Installing dependencies (npm install, 1-3 minutes)"
  if (Test-Path "node_modules") { Ok "node_modules already present - refreshing" }
  & npm install
  if ($LASTEXITCODE -ne 0) { Fail "npm install failed. Scroll up for the first error line (often a proxy or permissions problem)." }
  Ok "Dependencies installed"
} else {
  Step "Skipping npm install (-SkipInstall)"
}

# -------------------------------------------------------------------- PostgreSQL
Step "Looking for PostgreSQL"
$searchRoots = @("C:\Program Files\PostgreSQL", "C:\Program Files (x86)\PostgreSQL")
$pgBin = $null
foreach ($root in $searchRoots) {
  if (Test-Path $root) {
    $versionDirs = Get-ChildItem $root -Directory | Sort-Object Name -Descending
    foreach ($dir in $versionDirs) {
      $candidate = Join-Path $dir.FullName "bin"
      if (Test-Path (Join-Path $candidate "psql.exe")) {
        $pgBin = $candidate
        Ok "Found PostgreSQL $($dir.Name) at $candidate"
        break
      }
    }
  }
  if ($pgBin) { break }
}

if (-not $pgBin) {
  Warn "PostgreSQL was not found in C:\Program Files\PostgreSQL."
  Warn "If it is installed elsewhere or you use a cloud database, ignore this and make sure DATABASE_URL is correct."
  Write-Host "  Install with:  winget install -e --id PostgreSQL.PostgreSQL.18"
} else {
  $services = @(Get-Service -Name "postgresql*" -ErrorAction SilentlyContinue)
  if ($services.Count -eq 0) {
    Warn "No postgresql service found; start PostgreSQL with pgAdmin or the Services app if the next step fails."
  } else {
    foreach ($service in $services) {
      if ($service.Status -ne "Running") {
        Write-Host "  Starting service $($service.Name) (needs Administrator)…"
        try {
          Start-Service $service.Name
          Start-Sleep -Seconds 2
          Ok "Service $($service.Name) started"
        } catch {
          Warn "Could not start $($service.Name): $($_.Exception.Message)"
          Warn "Open an Administrator PowerShell and run:  Start-Service $($service.Name)"
        }
      } else {
        Ok "Service $($service.Name) is running"
      }
    }
  }
}

# ----------------------------------------------------------------------- .env
Step "Preparing .env"
$envPath = Join-Path $projectPath ".env"
$examplePath = Join-Path $projectPath ".env.example"

# This script is self-sufficient: it never depends on the optional .env.example
# template (dotfiles are sometimes dropped by ZIP tools or copy/paste downloads).
$templateLines = @(
  "# Mail Checker - local configuration (created by setup.ps1)",
  "# DATABASE_URL is filled in automatically by the setup script.",
  "",
  "DATABASE_URL=",
  "",
  "# Optional: free Telegram delivery (https://t.me/BotFather)",
  "TELEGRAM_BOT_TOKEN=",
  "TELEGRAM_CHAT_ID=",
  "",
  "# Optional: password-protect the app when hosting it publicly",
  "APP_PASSWORD=",
  ""
)

if (-not (Test-Path $envPath)) {
  if (Test-Path $examplePath) {
    Copy-Item $examplePath $envPath
    Ok "Created .env from .env.example"
  } else {
    [System.IO.File]::WriteAllLines($envPath, $templateLines, (New-Object System.Text.UTF8Encoding($false)))
    Ok "Created a fresh .env (the .env.example template was not present - that is fine)"
    Write-Host "  Tip: the project also ships .env.example; some ZIP tools hide dotfiles. This file replaces it." -ForegroundColor DarkGray
  }
} else {
  Ok ".env already exists - keeping your settings"
}

# Read current DATABASE_URL
$lines = @(Get-Content $envPath)
if ($lines.Count -eq 0) { $lines = $templateLines }
$hasUrlLine = $false
foreach ($line in $lines) { if ($line -match "^\s*DATABASE_URL\s*=") { $hasUrlLine = $true; break } }
if (-not $hasUrlLine) { $lines += "DATABASE_URL=" }
$currentUrl = ""
foreach ($line in $lines) {
  if ($line -match "^\s*DATABASE_URL\s*=") {
    $currentUrl = ($line -replace "^\s*DATABASE_URL\s*=", "").Trim()
    break
  }
}

$needsDatabase = $true
if (-not [string]::IsNullOrWhiteSpace($currentUrl)) {
  if ($currentUrl -match "YOUR_PASSWORD|CHANGE_ME|your-password") {
    Warn "DATABASE_URL still contains a placeholder password - it will be replaced."
  } elseif ($currentUrl -notmatch "^postgres(ql)?://") {
    Warn "DATABASE_URL does not look like a PostgreSQL URL - it will be replaced."
  } else {
    $needsDatabase = $false
    Ok "Using the DATABASE_URL already in .env"
  }
}

if ($needsDatabase) {
  Step "Configuring the database connection"
  Write-Host "  Windows does not need createdb/psql on your PATH - this script talks to PostgreSQL directly."
  if ([string]::IsNullOrWhiteSpace($PgPassword)) {
    Write-Host "  Enter the password for PostgreSQL user '$PgUser' (chosen during installation)."
    Write-Host "  Nothing is shown while you type; the password only goes into .env on this computer."
    $secure = Read-Host "  PostgreSQL password" -AsSecureString
    if ($secure.Length -gt 0) {
      $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
      try {
        $PgPassword = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
      } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
      }
    }
  }

  if ([string]::IsNullOrWhiteSpace($PgPassword)) {
    Fail "No password supplied. Re-run and type the postgres password, or edit DATABASE_URL in .env manually."
  }

  $encodedUser = [System.Uri]::EscapeDataString($PgUser)
  $encodedPassword = [System.Uri]::EscapeDataString($PgPassword)
  $newUrl = "postgresql://$encodedUser`:$encodedPassword@$PgHost`:$PgPort/$DbName"

  $updated = @()
  $foundUrlLine = $false
  foreach ($line in $lines) {
    if ($line -match "^\s*DATABASE_URL\s*=") {
      $updated += "DATABASE_URL=$newUrl"
      $foundUrlLine = $true
    } else {
      $updated += $line
    }
  }
  if (-not $foundUrlLine) { $updated += "DATABASE_URL=$newUrl" }
  [System.IO.File]::WriteAllLines($envPath, $updated, (New-Object System.Text.UTF8Encoding($false)))
  $env:DATABASE_URL = $newUrl
  Ok "Wrote DATABASE_URL to .env (database: $DbName on $PgHost`:$PgPort)"
}

# ------------------------------------------------- create DB + verify connection
Step "Creating the database if needed (script uses the pg driver, not createdb)"
& node scripts\init-db.mjs
if ($LASTEXITCODE -ne 0) {
  Fail @"
Could not connect to PostgreSQL.

Checklist:
  1. Is the service running?   Get-Service postgresql*   then   Start-Service postgresql-x64-18
     (use an Administrator PowerShell window)
  2. Is the password correct?  It is the one you typed while installing PostgreSQL.
     Special characters must be URL-encoded in .env:  @ -> %40   : -> %3A   # -> %23
  3. Prefer no local database? Create a free one at https://neon.tech, copy its
     connection string into DATABASE_URL (keep ?sslmode=require) and run:
        node scripts/init-db.mjs
        npx drizzle-kit push --force
"@
}

# ------------------------------------------------------------------------ tables
if (-not $NoPush) {
  Step "Creating tables (drizzle-kit push)"
  & npx drizzle-kit push --force
  if ($LASTEXITCODE -ne 0) { Fail "drizzle-kit push failed. Re-run: npx drizzle-kit push --force" }
  Ok "Tables ready"
} else {
  Step "Skipping drizzle-kit push (-NoPush)"
}

# ------------------------------------------------------------------- next steps
Write-Host ""
Write-Host "=====================================================================" -ForegroundColor Green
Write-Host " Setup complete. The database and tables are ready." -ForegroundColor Green
Write-Host ""
Write-Host " Start the tool by typing EXACTLY this (nothing after it):" -ForegroundColor White
Write-Host ""
Write-Host "     npm run dev" -ForegroundColor Yellow
Write-Host ""
Write-Host " Do NOT add an arrow or a URL to the command. Typing" -ForegroundColor Gray
Write-Host "   npm run dev -> http://localhost:3000" -ForegroundColor DarkGray
Write-Host " makes Next.js look for a folder named '->' and fail." -ForegroundColor Gray
Write-Host ""
Write-Host " Then open this address in your browser:" -ForegroundColor White
Write-Host "     http://localhost:3000" -ForegroundColor White
Write-Host ""
Write-Host " Healthcheck (should show {\"ok\":true}):" -ForegroundColor Gray
Write-Host "     http://localhost:3000/api/health" -ForegroundColor Gray
Write-Host ""
Write-Host " Leave the server window open; press Ctrl+C there to stop it." -ForegroundColor Gray
Write-Host " Next session: open PowerShell in $projectPath and run npm run dev" -ForegroundColor Gray
Write-Host "=====================================================================" -ForegroundColor Green
Write-Host ""
Pause-IfInteractive
