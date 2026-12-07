# Mail Checker

Validate email lists with **MX / SPF / DMARC DNS intelligence** and **10 provider APIs** (BounceZero, QuickEmailVerification, ZeroBounce, Emailable, Hunter, Abstract, Kickbox, Mailboxlayer, DeBounce, custom URL templates). Multi-key rotation, filters + presets, CSV export and **free Telegram delivery**.

Next.js 16 · React 19 · TypeScript · PostgreSQL + Drizzle ORM · Tailwind CSS 4.
All provider/DNS calls run server-side: no browser CORS problems, API keys never reach the browser.

> **Maintaining or extending the project?** Read [`HANDOFF.md`](HANDOFF.md) — a complete engineering handoff
> (architecture, schema, API routes, provider adapters, error playbook, how to change things). It is written to be
> pasted into any AI assistant when you need help modifying the code.

**Contents**

0. [Getting the files](#0-getting-the-files)
1. [Run it locally (Windows quickstart first)](#1-run-it-locally-step-by-step)
1b. [Port 25 (SMTP) verification](#1b-port-25-smtp-verification)
1c. [Where to host for port 25](#1c-where-to-host-for-port-25-the-only-tricky-requirement)
2. [Using it day to day](#2-using-it-day-to-day)
3. [Database options](#3-database-options)
3b. [Deploy from a separate folder](#3b-deploy-from-a-separate-folder-recommended-for-vercel)
3c. [GitHub Codespaces (work anywhere)](#3c-github-codespaces-work-anywhere)
4. [Deploy on Vercel + Neon](#4-deploy-on-vercel--neon-free-15-minutes)
5. [Host on GitHub (what GitHub can and cannot do)](#5-github-what-it-can-and-cannot-do)
6. [Host on a VPS with Docker](#6-host-on-a-vps-with-docker)
6b. [Copying onto an existing private host](#6b-copying-onto-a-private-host-you-already-installed-reinstall-checklist)
7. [Environment variables](#7-environment-variables)
8. [Telegram delivery setup](#8-telegram-delivery-setup-free)
9. [Troubleshooting](#9-troubleshooting)
10. [Project layout & commands](#10-project-layout--commands)

---

## 0. Getting the files

You need the **whole project folder** (the folder that contains `package.json`, `src/`, `scripts/`,
`setup-windows.cmd`), not individual files.

```powershell
git clone https://github.com/YOUR_USER/mail-checker.git C:\mail-checker
cd C:\mail-checker
dir            # must list setup-windows.cmd, start-windows.cmd, package.json, src, scripts
```

If you already have a working copy, just copy the changed files over it (see §6b) — no reinstall is required.

> **Error `The term '.\setup-windows.cmd' is not recognized`** means the file is not in the folder you are standing in.
> `Get-ChildItem -Filter setup-windows.cmd` tells you instantly; `cd` into the folder that contains it.

## 1. Run it locally (step by step)

> **You do not need this chat, this preview, or any AI service to run the app.** The source folder + Node.js + PostgreSQL is everything. Once started, it runs on your own computer at `http://localhost:3000`, and your data lives in your own database. Later sessions need only `npm run dev`.

### 1.1 If you are on Windows, start here (the 3 errors everyone hits)

| What you may have typed | Why it failed | What to do instead |
| --- | --- | --- |
| `createdb mail_checker` | The PostgreSQL installer does **not** add `C:\Program Files\PostgreSQL\18\bin` to PATH, so Windows cannot find `createdb`. | You do not need it — `setup-windows.cmd` creates the database for you. (Manual alternative: `& "C:\Program Files\PostgreSQL\18\bin\createdb.exe" -U postgres mail_checker`.) |
| `cd path/to/mail-checker` | `path/to/mail-checker` is a **placeholder**, not a real folder. PowerShell looked for `C:\WINDOWS\system32\path\to\mail-checker`. | `cd` to the folder that contains `package.json` (see 1.3). |
| `bash scripts/setup.sh` | `bash` is a macOS/Linux shell; Windows has PowerShell. | Run `setup-windows.cmd`, or `powershell -ExecutionPolicy Bypass -File scripts\setup.ps1`. |

Also: do not work from `C:\WINDOWS\system32` — that is the default folder when you open PowerShell as Administrator. Move into the project folder first.

### 1.2 Install the two prerequisites

| | Windows | macOS | Linux (Ubuntu/Debian) |
| --- | --- | --- | --- |
| **Node.js 22 LTS** | `winget install -e --id OpenJS.NodeJS.LTS` or the `.msi` from [nodejs.org](https://nodejs.org) | `brew install node@22` | `curl -fsSL https://deb.nodesource.com/setup_22.x \| sudo -E bash - && sudo apt install -y nodejs` |
| **PostgreSQL** | `winget install -e --id PostgreSQL.PostgreSQL.18` (or the installer). **Remember the `postgres` password and the port (5432).** | `brew install postgresql@16 && brew services start postgresql@16` | `sudo apt install -y postgresql && sudo systemctl start postgresql` |

Verify in a **new** terminal:

```powershell
node -v     # v22.x.x (must be >= 20.9)
npm -v      # 10.x
```

Windows does **not** need `psql`/`createdb` on PATH for this project. If you want them anyway, add `C:\Program Files\PostgreSQL\18\bin` to *System properties → Environment Variables → Path*, then reopen PowerShell.

### 1.3 Open a terminal **inside the project folder**

The correct folder is the one containing `package.json`.

- **File Explorer:** open the `mail-checker` folder → click the address bar → type `powershell` → Enter.
- **Or** press `Shift + right-click` inside the folder → *Open PowerShell window here*.
- **Or** from any terminal, `cd` to it, e.g. `cd $HOME\Downloads\mail-checker`.

Confirm you are in the right place:

```powershell
dir package.json        # macOS/Linux: ls package.json
```

If you see *cannot find path*, you are in the wrong folder — a ZIP often extracts into a nested folder such as `Downloads\mail-checker\mail-checker`. Use:

```powershell
Get-ChildItem -Path $HOME\Downloads -Recurse -Depth 3 -Filter package.json -ErrorAction SilentlyContinue
```

### 1.4 Run the automatic setup

**Windows** (creates `.env`, starts the PostgreSQL service, creates the database, writes `DATABASE_URL`, creates tables):

```powershell
.\setup-windows.cmd
```

Double-clicking `setup-windows.cmd` also works. It asks for your PostgreSQL password once (the one you chose during installation; nothing is displayed while typing). Non-interactive variant:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1 -PgPassword "your_postgres_password"
```

**macOS / Linux:**

```bash
bash scripts/setup.sh
```

<details>
<summary><b>Manual setup (any OS, no script)</b></summary>

```bash
npm install
cp .env.example .env          # Windows: copy .env.example .env
# edit .env → DATABASE_URL=postgresql://postgres:YOUR_PASSWORD@127.0.0.1:5432/mail_checker
node scripts/init-db.mjs      # creates the database (no createdb needed)
npx drizzle-kit push          # creates the tables
```
</details>

### 1.5 Fill in `.env` (only if the script could not)

```env
DATABASE_URL=postgresql://postgres:YOUR_PASSWORD@127.0.0.1:5432/mail_checker
```

- Use the password from installation. **URL-encode** special characters: `@` → `%40`, `:` → `%3A`, `#` → `%23`, `/` → `%2F`.
- Windows service should be running: `Get-Service postgresql*` then `Start-Service postgresql-x64-18` (Administrator PowerShell).
- Forgot the password? See [Troubleshooting](#9-troubleshooting) — or skip local PostgreSQL entirely with a free [Neon](https://neon.tech) database.
- Optional values (`APP_PASSWORD`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`) can stay empty locally.

Verify the connection at any time:

```bash
node scripts/init-db.mjs
```

### 1.6 Create the tables

The setup script already does this; run it manually after updates or on a new database:

```bash
npx drizzle-kit push
```

Expected: `[✓] Changes applied`.

### 1.7 Start the app

Type **exactly** this command — nothing after it:

```bash
npm run dev
```

Then open <http://localhost:3000> in your browser. The command line shows `Ready` and the URL once it is compiled.

> **Do not append an arrow or a URL to the command.** `npm run dev → http://localhost:3000` passes `→` and the URL to
> Next.js as arguments, which produces:
> `Invalid project directory provided, no such directory: C:\mail-checker\→`.
> Same for `npm run dev http://localhost:3000` — run the command alone.

Production mode instead (build once, then serve):

```bash
npm run build
npm run start
```

**Windows shortcuts:**

| File | What it does |
| --- | --- |
| `start-windows.cmd` | Starts the server **and** opens the browser. Double-click it instead of typing anything. |
| `check-windows.cmd` | Diagnoses an installation: Node version, project files, `.env`, DB login, tables — then prints the exact start command. |

If something looks broken, run `check-windows.cmd` first: it tells you precisely which step is failing.

Check <http://localhost:3000/api/health>: it should show `{"ok":true}`. Stop the server with `Ctrl + C` in the same window.

### 1.8 Every time you come back later

```powershell
cd C:\path\to\mail-checker     # your folder
npm run dev
# open http://localhost:3000
```

Only after pulling new code or moving machines: `npm install`, then `npx drizzle-kit push`, then `npm run dev`. Your lists, API keys, presets, Telegram settings and run history stay in PostgreSQL — starting/stopping the app never deletes them.

### 1.9 Optional: run it like an installed app

- **Windows:** `start-windows.cmd`, or Task Scheduler → *At log on* → program `npm.cmd`, arguments `run start`, start in the project folder.
- **macOS/Linux:** `sudo npm i -g pm2 && npm run build && pm2 start npm --name mail-checker -- run start && pm2 save && pm2 startup`.
- **Open it from your phone on the same Wi-Fi:** visit `http://<your-computer-LAN-IP>:3000`. Do not port-forward this to the internet without HTTPS and `APP_PASSWORD`.

## 1b. Port 25 (SMTP) verification

The third mode opens **real SMTP sessions on port 25** to each recipient domain's MX and reads the reply to
`RCPT TO` — the only way to confirm a mailbox actually exists.

| Mode | What it proves | Cost |
| --- | --- | --- |
| DNS | domain accepts mail (MX/SPF/DMARC) | free |
| Provider API | provider's mailbox verdict | credits |
| **Port 25** | **live SMTP answer for this mailbox** | free, but needs an IP with port 25 open |

### Requirements (read before enabling)

1. **Port 25 must be open outbound on the machine running the app.** Home ISPs and most clouds (Vercel, AWS, GCP,
   Azure, Heroku) block it. Use a VPS with port 25 open (Hetzner, OVH, Contabo, netcup) or a local machine on a
   business line.
2. **A real `MAIL FROM` address on a domain you own** with SPF configured (e.g. `verify@yourdomain.com`). The
   placeholder `@example.com` is rejected on purpose — mail servers refuse probes with fake senders.
3. **A PTR/rDNS record** matching your HELO name improves acceptance. Set the HELO to your server's hostname.
4. **Do not use the same IP as your bulk sender.** Verifier traffic looks like probing; keep it separate.

The app tests this for you: in **Port 25** mode press **Test port 25 on this server**. It opens a session to
`gmail-smtp-in.l.google.com:25` from the server and reports success, latency and guidance. The run button stays
disabled until the probe passes (you can explicitly choose *Run anyway*).

### Built-in throttling (Spamhaus / ISP protection)

Aggressive probing gets an IP listed (Spamhaus PBL/SBL, ISP blocks). Defaults are deliberately conservative:

| Setting | Default | Effect |
| --- | --- | --- |
| Probes per batch | 10 | each step is one HTTP request |
| Cool-down every | **100 emails** | long pause, then again after the next 100, and so on |
| Cool-down length | **3 minutes** | ±10% jitter; grows up to **3×** if servers start refusing sessions |
| Delay between addresses | 1.5 s | plus random 0.4–1 s between different domains |
| Max probes per domain / run | 25 | prevents hammering one mail provider |
| Run cap | 1,000 addresses | split larger lists across runs |
| Concurrency | 1 | strictly serial — no bursts |

The UI shows a live cool-down countdown so you know the run is paused, not stuck. Sessions that receive `421` or
blocklist/policy text are marked **IP blocked**, three in a row raise the cool-down level for the rest of the run,
and successes lower it again.

### Reading the results

| Verdict | Meaning | Action |
| --- | --- | --- |
| **Mailbox exists** | MX accepted `RCPT TO` (250) | safe to keep |
| **Rejected** | MX answered `550`/`551`/`553` | suppress |
| **Catch-all** | random mailbox also accepted — domain accepts everything | treat as risky |
| **Greylisted** | temporary `450`/`451`/`452` | retry later |
| **IP blocked** | `421` or blocklist/policy refusal | stop, fix reputation, use another IP |
| **Port 25 blocked** | TCP session impossible (`ETIMEDOUT`/`ECONNREFUSED`) | host blocks port 25 |
| **Inconclusive** | unexpected reply / skipped | review manually |

Results, raw reply codes, MX host and latency are stored per row, filterable and included in the CSV export.
`Test & debug request` shows the same detail for provider modes; for port 25 use the readiness panel.

> Window users: allow Node through Windows Defender Firewall; test with
> `Test-NetConnection gmail-smtp-in.l.google.com -Port 25`. On Linux: `nc -vz gmail-smtp-in.l.google.com 25`.

---

## 1c. Where to host for port 25 (the only tricky requirement)

Port 25 **outbound** is blocked by default almost everywhere, because it is the spam port. The app tells you
immediately: *Port 25* mode → **Test port 25 on this server** returns either a real SMTP answer or
`Port 25 blocked`, plus your egress IP, rDNS and Spamhaus status.

### Can I host it in a code sandbox like the one this was built in?

The preview sandbox is an **ephemeral development VM** (it has open egress, which is why the port-25 probe succeeded
there). It is **not a hosting service**: it resets, its filesystem is temporary, and its URL is not permanent. Never
run your production list checker or store your database there. Use it only to try code.

### Provider shortlist (verified against provider documentation, late 2026)

| Host | Outbound 25 by default | How to get it | Notes |
| --- | --- | --- | --- |
| **DigitalOcean** | Blocked (25, 465 **and** 587) | Not documented; only discretionary support tickets on aged accounts | Treat self-hosted SMTP as not viable here |
| **Hetzner Cloud** | Blocked (25 and 465) | *Limit request* after 1 month + first paid invoice, case-by-case | 587 stays open (irrelevant for probing) |
| **Hetzner dedicated/root** | Generally open | — | Best value if you want a dedicated verifier box |
| **Vultr** | Blocked on new instances | Support ticket, case-by-case, not guaranteed | 465/587 open |
| **AWS EC2 / Lightsail** | Blocked | “Request to remove email sending limitations” form, **per Region**, up to 48 h, can be rejected | Also request rDNS for your Elastic IP in the same form |
| **Google Cloud / Azure** | Blocked (Azure: most subscription types) | Support request, frequently refused | Not recommended |
| **Scaleway / BinaryLane / Linode (some accounts)** | Blocked | Support request | Verify before paying |
| **Oracle Cloud Always Free** | Blocked | Request; often refused | Cheap but unreliable for this |
| **Contabo / netcup / OVH (VPS or dedicated)** | Commonly open | — | Cheap; verify with the one-line test below within the refund window |
| **Vercel / Netlify / Render / Railway / Fly / Cloudflare** | Blocked | **No way** — serverless has no egress 25 | Use provider-API mode there, or host the SMTP worker elsewhere |

Policies change. Always run the test on a fresh box **before** you buy a long contract.

### The one-line test on any candidate server

```bash
nc -vz -w 10 gmail-smtp-in.l.google.com 25     # "succeeded" = port open
# Windows PowerShell:
Test-NetConnection gmail-smtp-in.l.google.com -Port 25
```

Then start the app and use **Test port 25 on this server** — it additionally reports your public IP, rDNS and whether
that IP is Spamhaus-listed.

### Recommended setup (works first time)

1. **Rent a small VPS** at a provider whose 25 is open (or request the unblock first). 1 vCPU / 1 GB is plenty.
2. Ask for **rDNS/PTR** = your mail hostname (e.g. `verify.yourdomain.com`), and point an `A` record at the IP.
3. Install Docker and deploy this app (section 6), with `APP_PASSWORD` set.
4. Set **HELO** to that hostname and **MAIL FROM** to `verify@yourdomain.com`; publish SPF for that domain
   (`v=spf1 ip4:YOUR.SERVER.IP -all` is enough — you are not sending mail, only probing).
5. Press **Test port 25**: expect a green *Port open*, **not** Spamhaus-listed, rDNS matching.
6. Keep the cool-downs (3 min per 100) and per-domain limit at their defaults. Use a **different IP** from your
   bulk-sending domain if you can: probing traffic should not share reputation with marketing mail.

### Template for asking a provider to unblock 25

> Hello — please remove the outbound port 25 restriction on server `<IP / server name>`.
> The server runs a self-hosted email list verifier for our own mailing lists: it connects to the recipient domain's
> MX over port 25, sends `EHLO` + `MAIL FROM` and reads the `RCPT TO` reply to detect invalid mailboxes before we send.
> We do not send bulk or marketing email from this host, there is no open relay, and probing is rate-limited to
> ~10 addresses per batch with multi-minute cool-downs.
> rDNS: `<IP>` → `<mail hostname>` (A record matches). Sending domain SPF: `v=spf1 ip4:<IP> -all`.
> Expected volume: <N> probes/day.

### If port 25 cannot be unblocked

You still have two working paths in the app: **DNS mode** (free, signals) and **Provider API mode** (10 providers,
mailbox-level). No SMTP relay or port-587 service can replace direct port-25 probing — mailbox verification requires
talking to the recipient's MX on 25.

---

## 2. Using it day to day

1. **Port 25 mode** (see 1b): test the port once, then verify mailboxes over live SMTP with automatic cool-downs.
2. **DNS mode** (free, instant): paste addresses → *Run DNS checks*. Checks MX, A/AAAA fallback, SPF policy, DMARC policy, duplicates, role accounts, disposables, free providers and near-miss typos.
3. **Provider mode** (mailbox-level): *Provider & keys* → choose provider → paste key → **Add** (validated immediately, stored masked) → select one or more keys → *Verify*.
4. **Multiple keys:** tick each key you want; the runner rotates across them and skips any key that is invalid, rate-limited or out of credits.
5. **Debug a provider:** *Test & debug request* shows the exact URL, HTTP status, latency and raw JSON response.
6. **Filter & export:** filter groups + search + saved presets, then *Export filtered / Export all* (download, copy-to-clipboard, or open in a new tab) or **Send to Telegram**.
7. **History:** every run is stored; reopen it from *Recent runs* and re-export any segment.

---

## 3. Database options

The app only needs a standard PostgreSQL connection string. Any of these work:

| Option | Free tier | Best for | `DATABASE_URL` shape |
| --- | --- | --- | --- |
| **Local PostgreSQL** | free | private/local use | `postgresql://postgres:pw@127.0.0.1:5432/mail_checker` |
| **Neon** (recommended for Vercel) | 0.5 GB, autosuspend | serverless hosting | `postgresql://user:pw@ep-xxx-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require` |
| **Supabase** | 500 MB | extra dashboard/auth | `postgresql://postgres.xxxx:pw@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?sslmode=require` |
| **Railway / Render** | trial/small | one-click Postgres | copied from their dashboard |
| **Docker compose (section 6)** | free | VPS | `postgresql://postgres:pw@db:5432/mail_checker` |

**Which is "good"?** For a hosted app, use **Neon** (serverless-friendly, pooled endpoint, generous free tier, instant branching) or **Supabase** if you also want a database GUI. For a VPS, the bundled **Postgres container** is the simplest reliable choice.

Two connection-string notes:

- **Use the pooled endpoint** (Neon `-pooler`, Supabase port `6543`) as the app's `DATABASE_URL` when deploying serverless. Use a **direct** endpoint for `drizzle-kit push` if your provider offers both and the pooled one misbehaves during DDL.
- Always append `?sslmode=require` for hosted databases.

Migrating later (e.g. local → Neon):

```bash
# export from the old DB
pg_dump "postgresql://old/url" > backup.sql
# import into the new one
psql "postgresql://new/url?sslmode=require" < backup.sql
```

Then point `DATABASE_URL` at the new database and restart/redeploy.

---

## 3c. GitHub Codespaces (work anywhere)

A **dev environment**, not a host. One click gives you Node 22 + PostgreSQL in the browser; the repo ships
`.devcontainer/devcontainer.json` and `scripts/codespace-setup.sh`, which install dependencies, provision PostgreSQL,
create the `mail_checker` database, write `.env` and push the schema automatically.

```text
Code ▾ → Codespaces → Create codespace on main      (2-core machine is enough)
# wait for "Setup complete", copy the printed app password
npm run dev
# Ports panel → port 3000 → Public → open https://<codespace>-3000.app.github.dev
```

Limits you must know:

- The forwarded URL **dies when the Codespace stops**, and sessions are capped at **12 hours** (idle timeout 30 min).
- Free quota: **120 core-hours + 15 GB-month** (≈60 hours on 2-core); stopped Codespaces are deleted after 30 days.
- **Port 25 is blocked** (Azure egress. `Test port 25` confirms it). DNS + provider modes work normally.
- A **Public** port means anyone with the link can spend your provider credits — keep `APP_PASSWORD` set.

Use Codespaces to develop and test; use Vercel (web app) or a VPS (port 25) for an always-on link. Full walkthrough,
cost table and workflow: **[CODESPACES.md](CODESPACES.md)**.

---

## 3b. Deploy from a separate folder (recommended for Vercel)

Your working install (with `node_modules` and `.env` for your local or private database) stays untouched. Do every
deployment step in a **clean copy**:

```powershell
# 1. copy ONLY the source into a new folder — never node_modules, .next or .env
robocopy "C:\mail-checker" "C:\deploy\mail-checker" /E /XD node_modules .next .git /XF .env

# macOS / Linux equivalent
rsync -av --exclude node_modules --exclude .next --exclude .git --exclude .env \
      ~/mail-checker/ ~/deploy/mail-checker/

cd C:\deploy\mail-checker
dir     # expect: src, scripts, public, package.json, package-lock.json, .env.example, README.md
```

2. **Do not** copy `.env`. Deployment secrets belong in Vercel's dashboard. The copy needs no `.env` at all: Vercel
   injects `DATABASE_URL` at runtime, and `npx drizzle-kit push` reads it from the environment for that one command.
3. Create the tables from this folder, using the Neon URL inline:
   ```powershell
   $env:DATABASE_URL="postgresql://…-pooler…/neondb?sslmode=require"; npx drizzle-kit push
   ```
   (No `npm install` needed just for this step — `npx` downloads drizzle-kit on demand.)
4. Push **this** folder to GitHub (a fresh `git init` has no history linking it to your working copy), then import it in
   Vercel (§4).

Why this is safe and works:

| Concern | Reality |
| --- | --- |
| "I don't have `node_modules` in the new folder" | Vercel runs `npm install` from `package-lock.json`; locally `npx drizzle-kit push` self-installs |
| "My `.env` points at my PC database" | It is excluded; the deployed app only ever uses Vercel's `DATABASE_URL` |
| "Will my working install break?" | No. It is a different folder, different `node_modules`, different `.env` and different database |
| "Is the code path-dependent?" | No. Verified: a pristine copy installed, created a fresh database, pushed the schema, built and served `/` with `/api/health` OK |
| "Do the two installs share data?" | Only if you point both `.env` files at the same database. Use Neon for Vercel, keep local PostgreSQL local |

Useful extras in the copy: `Dockerfile` + `docker-compose.yml` (VPS), `setup-windows.cmd` / `check-windows.cmd` (local
reinstall), `HANDOFF.md` (full technical handoff).

---

## 4. Deploy on Vercel + Neon (free, ~15 minutes)

Vercel hosts the Next.js app; Neon provides PostgreSQL. **Port 25 does not work on Vercel** (serverless egress blocks
it) — use DNS mode and provider-API mode there, and run the port-25 verifier on a small VPS (§1c). Everything else,
including the database, exports, filters, history and Telegram delivery, works normally.

### 4.1 Create the database (Neon)

1. Sign up at <https://neon.tech> → **Create project** (name it `mail-checker`, pick the region closest to your users).
2. Open **Connect** (or *Dashboard → Connection details*) and copy the **pooled** connection string:
   ```
   postgresql://neondb_owner:XXXXXXXX@ep-cool-name-123456-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require
   ```
   Use the host that ends with **`-pooler`** — serverless functions open many short-lived connections, and the pooled
   endpoint is what keeps Neon happy. Keep `?sslmode=require`.
3. Save that string somewhere private; it is your `DATABASE_URL`.

### 4.2 Create the database tables (once, from your computer)

The Vercel build does **not** create tables. Run this locally in the project folder with the production URL:

```bash
# macOS / Linux
DATABASE_URL="postgresql://…-pooler…/neondb?sslmode=require" npx drizzle-kit push

# Windows PowerShell
$env:DATABASE_URL="postgresql://…-pooler…/neondb?sslmode=require"; npx drizzle-kit push
```

Expected: `[✓] Changes applied`. This creates the six tables (`jobs`, `job_items`, `provider_keys`, `presets`,
`integrations`, `deliveries`). Re-run the same command after any update that changes `src/db/schema.ts`.

### 4.3 Put the code on GitHub

1. <https://github.com/new> → repository name `mail-checker` → **Private** → *Create repository*.
2. From the project folder:
   ```bash
   git init
   git add .
   git commit -m "Mail Checker"
   git branch -M main
   git remote add origin https://github.com/YOUR_USER/mail-checker.git
   git push -u origin main
   ```
   `.env` is git-ignored, so no secrets are uploaded. (GitHub CLI alternative: `gh repo create mail-checker --private --source=. --push`.)

### 4.2a Use the DIRECT Neon host for `drizzle-kit push` (common trap)

Neon's **pooled** endpoint (`…-pooler…`, port 5432 via pgbouncer) is correct for the running app but frequently
**refuses or silently skips DDL**: `drizzle-kit push` stops at `Pulling schema from database…` and returns to the prompt
without `[✓] Changes applied`.

| Purpose | Which Neon URL |
| --- | --- |
| App runtime (`DATABASE_URL` in Vercel / `.env`) | **pooled** host with `-pooler` + `?sslmode=require` |
| `npx drizzle-kit push` (create/alter tables) | **direct** host — same string with `-pooler` removed |

Neon → **Connect** → switch **Pooled connection: OFF** → copy. It looks like
`postgresql://neondb_owner:PASSWORD@ep-…-123456.c-16.us-east-1.aws.neon.tech/neondb?sslmode=require`
(no `-pooler`, preferably no `channel_binding` parameter).

```powershell
$env:DATABASE_URL="postgresql://neondb_owner:PASSWORD@ep-…-123456.c-16.us-east-1.aws.neon.tech/neondb?sslmode=require"
npx drizzle-kit push --force     # must print [✓] Changes applied
```

Verify in Neon → **SQL Editor**:

```sql
select tablename from pg_tables where schemaname = 'public' order by tablename;
-- expected: deliveries, integrations, job_items, jobs, presets, provider_keys
```

Then keep the **pooled** URL in Vercel (serverless connection handling) and redeploy.

### 4.2b Verify the tables actually landed (recommended)

`drizzle-kit push` sometimes finishes without a clear confirmation line. Check with the bundled script:

```powershell
$env:DATABASE_URL="postgresql://…-pooler…/neondb?sslmode=require"; npm run db:check
```

Expected:

```
✔ Connected to ep-…-pooler.…neon.tech/neondb
Tables found (6): deliveries, integrations, job_items, jobs, presets, provider_keys
✔ All application tables exist
```

If it reports `Missing: …`, run `npx drizzle-kit push --force` and check again. If the connection fails, the script
prints the usual causes (URL-encoded password, `-pooler` host, `?sslmode=require`).

> Neon's “Connect” dialog may include `&channel_binding=require` and newer `pg` prints an SSL-mode **warning**
> (`'require' … treated as an alias for 'verify-full'`). The warning is harmless. If a client ever refuses the URL,
> drop `channel_binding` or use `?sslmode=require&uselibpqcompat=true`.

### 4.3b Pre-flight: is the pushed repo the current code?

Run this in the repository folder you pushed. Everything must pass before you import into Vercel:

```bash
git log --oneline -1                      # your latest commit
grep '"name"' package.json                # "mail-checker"
ls src/lib/smtp.ts src/app/api/smtp/probe/route.ts src/app/api/instance/route.ts .devcontainer CODESPACES.md
ls public/index.html src/app/download 2>/dev/null   # must NOT exist (removed)
```

If any file is missing, you pushed an older copy. Copy the current files over the repo
(`robocopy C:\mail-checker C:\repo\mail-checker /E /XD node_modules .next .git /XF .env`), then:

```bash
git add -A && git commit -m "sync latest" && git push
```

### 4.4 Import into Vercel

1. Go to <https://vercel.com/new> → **Import Git Repository** → authorise GitHub if asked → pick `mail-checker`.
2. **Configure Project** — leave everything default:
   - Framework preset: **Next.js** (auto-detected)
   - Root directory: `./`
   - Build command: `npm run build` · Output: `.next` · Install: `npm install`
   - Node.js version: **22.x** (Project → Settings → General if you need to change it)
3. Open **Environment Variables** and add these *before* the first deploy:

   | Name | Value | Environments |
   | --- | --- | --- |
   | `DATABASE_URL` | the Neon pooled string with `?sslmode=require` | Production, Preview, Development |
   | `APP_PASSWORD` | long random value (`openssl rand -base64 24`) — protects the public URL | Production |
   | `TELEGRAM_BOT_TOKEN` | optional, for free Telegram delivery | Production |
   | `TELEGRAM_CHAT_ID` | optional | Production |

4. Press **Deploy**. First build takes about 1–2 minutes; the app is framework-detected so no `vercel.json` is needed.

### 4.4b “Create” is greyed out on the Vercel import screen

That screen text (“Create a Git repository to easily update your project…”) is generic marketing copy — nothing is
wrong with your repo. A disabled **Create** button means **Vercel's GitHub App cannot see the repository** (or the
Vercel↔GitHub connection expired). Fix it on GitHub, then come back:

1. On that Vercel screen click **GitHub** under *Git Providers* (or **Adjust GitHub App Permissions** /
   **Configure GitHub App** if you are on the repository list).
2. GitHub opens **Settings → Applications → Installed GitHub Apps → Vercel → Configure**
   (direct link: <https://github.com/settings/installations>).
3. Under **Repository access**, either pick **Only select repositories → Select repositories → `email-list-checker`**,
   or choose **All repositories**. Click **Save**.
4. Return to Vercel and refresh the import screen — **Create** becomes clickable.
5. If GitHub shows the app installed but Vercel still fails, the connection expired: Vercel →
   **Account Settings → Authentication → reconnect GitHub**, then retry.

Requirements if the repo lives in an organisation: you must be an org **Owner**, or a **member with write/admin access**
to that repository; outside collaborators cannot import. For a personal repo you must be the repository owner.

**No GitHub App at all?** You can deploy the local folder straight from the CLI instead — it skips the Git integration
(and therefore automatic deploys on push):

```bash
npx vercel login
npx vercel --prod        # run inside the project folder; add env vars when prompted
npx vercel env add DATABASE_URL production   # or set them in the dashboard
```

### 4.5 Verify the deployment

| URL | Expected |
| --- | --- |
| `/api/health` | `{"ok":true,"database":"…-pooler…/neondb","latencyMs":N,"runtime":"vercel"}` |
| `/api/instance` | `appPath: "/"`, environment `production`, modes `dns,api,smtp`, Node version |
| `/` | the checker (Basic-auth prompt if `APP_PASSWORD` is set — any username + that password) |

`/api/health` is the fastest way to diagnose a bad database URL: the response names the host it connected to and the
error message if it failed.

**First run (5 minutes):**

1. **DNS mode** — paste 5 addresses → *Run DNS checks* → rows appear with MX/SPF/DMARC verdicts.
2. **Export** — *Export all* → file downloads (or use *Copy CSV* if the browser blocks downloads).
3. **Provider keys** — *Provider & keys* → choose a provider → paste a key → *Add* (validated instantly) → run in API mode.
4. **Telegram** (optional) — *Send to Telegram* → token from @BotFather → *Save & test* → Start the bot → *Find chat IDs* → send.
5. Confirm rows persist: reload the page; history is read from Neon, so it survives redeploys.

### 4.6 Serverless settings you may need

- Each verification batch is one request (`POST /api/jobs/[id]/step`). Keep the browser tab open while a run processes.
- Hobby functions have a short execution window. If you see timeouts on big lists, lower the batch sizes in
  `src/lib/engine.ts` — e.g. `BATCH_SIZE = { dns: 15, api: 5, smtp: 10 }` — and redeploy. Long SMTP cool-downs are
  handled *client-side* (the UI sleeps), so they do not hold a function open.
- **Port 25 cannot be used on Vercel.** `Test port 25 on this server` will report *Port 25 blocked*; that is the
  platform, not a bug. Use a VPS (§1c) for SMTP mode.
- Free Hobby is for non-commercial use; check Vercel's terms for a paid workload.

### 4.7 Using Telegram delivery on Vercel

Save the bot token + chat id in the app (**Send to Telegram → Connect a bot**, with `getMe` validation and *Find chat IDs*),
or set `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` in Vercel. Sending uses the outbound HTTPS API, so it works on serverless.

### 4.8 Updates, env changes and a custom domain

- **Code update:** `git add -A && git commit -m "update" && git push` → Vercel rebuilds automatically (watch *Deployments*).
- **Schema update:** if `src/db/schema.ts` changed, run §4.2 again with the production `DATABASE_URL`.
- **Env var change:** Project → **Settings → Environment Variables** → edit → **Deployments → ⋯ → Redeploy**
  (env changes are not applied to an existing deployment until you redeploy).
- **Rollback:** *Deployments* → pick a previous one → **Promote to Production**.
- **Custom domain:** **Settings → Domains → Add** → create the DNS records Vercel shows → TLS is automatic. Set
  `APP_PASSWORD` *before* pointing a public domain at the app.
- **Logs:** *Deployments → Functions* or `vercel logs <deployment-url>`; database errors also surface in `/api/health`.

## 5. GitHub: what it can and cannot do

**GitHub is not a web host.** It stores code (and runs CI); it does not keep a Node server running. What it *does* give you:

- **Backups + version history** of your project.
- **A deploy trigger**: Vercel/Railway/Render watch the repo and redeploy on every push.
- **Free CI**: the included [`.github/workflows/ci.yml`](.github/workflows/ci.yml) spins up PostgreSQL, creates the schema, then runs typecheck, lint and a production build on every push.

Publish the project:

1. <https://github.com/new> → name `mail-checker` → **Private** (recommended: your source includes provider integration code) → *Create repository*.
2. In the project folder:
   ```bash
   git init
   git add .
   git commit -m "Initial commit"
   git branch -M main
   git remote add origin https://github.com/YOUR_USER/mail-checker.git
   git push -u origin main
   ```
   (With the GitHub CLI installed: `gh repo create mail-checker --private --source=. --push`.)
3. Use **codespaces** only if you want a cloud dev environment; for real hosting choose Vercel (section 4) or a VPS (section 6).

Do **not** commit `.env` — it is already ignored. If you ever paste a key into a file by accident, rotate that key with the provider.

---

## 6. Host on a VPS with Docker

Works on any Ubuntu 22.04/24.04 box with ≥1 GB RAM; no serverless timeouts.

```bash
sudo apt update && sudo apt install -y docker.io docker-compose-plugin git
sudo usermod -aG docker $USER && newgrp docker

git clone https://github.com/YOUR_USER/mail-checker.git
cd mail-checker
cp .env.example .env
nano .env          # set POSTGRES_PASSWORD, APP_PASSWORD, optional Telegram
docker compose up -d --build
docker compose ps                  # db + app healthy
docker compose logs -f app
```

Open `http://SERVER_IP:3000`. Tables are created automatically on container start.

HTTPS with Nginx + Certbot:

```nginx
# /etc/nginx/sites-available/mail-checker
server {
    listen 80;
    server_name checker.example.com;
    client_max_body_size 8m;
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/mail-checker /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d checker.example.com
```

Updates: `git pull && docker compose up -d --build`.
Backups: `docker compose exec db pg_dump -U postgres mail_checker > backup-$(date +%F).sql`.

Without Docker: `npm ci && npx drizzle-kit push && npm run build`, then run `npm run start` under PM2 and proxy it with Nginx the same way.

---

## 6b. Copying onto a private host you already installed (reinstall checklist)

Safe — no new npm dependencies were added for port 25 (it uses Node's built-in `net`) and only one column is new.
Copy the files, then run these commands **in the project folder**:

```bash
# 1. stop the running app (Ctrl+C, pm2 stop mail-checker, or docker compose down)

# 2. copy the files over the old folder (keep .env and node_modules)
#    Windows: robocopy C:\new\mail-checker C:\mail-checker /E /XD node_modules .next .git
#    macOS/Linux: rsync -av --exclude node_modules --exclude .next --exclude .env new/ old/

# 3. dependencies (no new packages, but harmless and fast)
npm install

# 4. database — REQUIRED: adds jobs.smtp_state
npx drizzle-kit push

# 5. clear the old build (route table changed: / moved, /checker + /api/smtp/probe + /api/instance added)
rm -rf .next
npm run build

# 6. start
npm run start        # or pm2 restart mail-checker / docker compose up -d --build
```

Docker users: just `docker compose up -d --build` — the container runs `drizzle-kit push --force` on boot.

Checks after restart:

```bash
curl -s  https://YOUR-HOST/api/health   # {"ok":true}
curl -s  https://YOUR-HOST/api/instance # origin, appPath "/", modes
curl -sI https://YOUR-HOST/             # 200 (the app)
```

Notes:

- **Keep your `.env`** — it holds `DATABASE_URL`, `APP_PASSWORD` and the Telegram token.
- If you previously had the ZIP download, delete the stale `public/downloads/` and `src/app/download/` folders; the new
  build no longer contains them.
- Deleting `.next` matters: stale route manifests cause 404s after routes move (for example the old `/` app page).
- Existing data is untouched: `drizzle-kit push` only adds the missing `smtp_state` column. Take a backup first if you
  want extra safety: `pg_dump "$DATABASE_URL" > backup.sql`.
- Port 25 still depends on the host, not on the code — run **Test port 25** after the restart.

---

## 7. Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | ✅ always | PostgreSQL connection string (runtime + `drizzle-kit`). Add `?sslmode=require` for hosted DBs. |
| `APP_PASSWORD` | public hosting ✅ | HTTP Basic auth on every route except `/api/health`. Any username works. Empty = no gate (local). |
| `TELEGRAM_BOT_TOKEN` | optional | Free delivery channel; also saveable in the UI. |
| `TELEGRAM_CHAT_ID` | optional | Default destination chat. |
| `BOUNCEZERO_BASE_URL` | optional | Override the BounceZero host only. |
| `PORT` | optional | `npm run start` port (default 3000). |

Secrets stay server-side; the browser only ever receives masked keys. **Never run a public deployment without `APP_PASSWORD`** — anyone with the URL could spend your verification credits. `.env` is git-ignored; Docker `environment:` values come from your shell/`.env` at compose time.

---

## 8. Telegram delivery setup (free)

1. Telegram → **[@BotFather](https://t.me/BotFather)** → `/newbot` → name it → copy the token (`123456789:AAE…`).
2. In the app → **Send to Telegram** card → *Connect a bot* → paste the token → **Save & test** (the server verifies it against Telegram).
3. Open your bot chat in Telegram and press **Start** (for groups, add the bot to the group first).
4. In the app press **Find chat IDs** → click the detected chat → **Save & test** → you receive a confirmation message.
5. Send **Filtered** or **All**, as a CSV report or a plain `.txt` list; enable *Auto-send after every run* if you want it automated.

If Telegram is unreachable from your host (rare corporate networks), the CSV export + clipboard fallback always works.

---

## 9. Troubleshooting

| Symptom | Fix |
| --- | --- |
| `The term '.\setup-windows.cmd' is not recognized` | The file is not in the current folder. Extract the full ZIP to `C:\mail-checker`, `cd` there, confirm with `dir` or `Get-ChildItem -Filter setup-windows.cmd` (section 0). |
| `createdb : The term 'createdb' is not recognized` | Windows does not put PostgreSQL on PATH. Use `.\setup-windows.cmd` (it creates the DB through Node), or the full path: `& "C:\Program Files\PostgreSQL\18\bin\createdb.exe" -U postgres mail_checker`. |
| `cd : Cannot find path ...\path\to\mail-checker` | `path/to/...` is a placeholder. `cd` into the real folder containing `package.json` (section 1.3). |
| `bash : The term 'bash' is not recognized` | You are on Windows: run `.\setup-windows.cmd` or `powershell -ExecutionPolicy Bypass -File scripts\setup.ps1`. `bash` is only for macOS/Linux. |
| `running scripts is disabled on this system` | `setup-windows.cmd` already bypasses it. Manually: `powershell -ExecutionPolicy Bypass -File scripts\setup.ps1`. |
| PowerShell opens in `C:\WINDOWS\system32` | You are in the Administrator home, not the project. `cd` to the project folder first. |
| `.env is missing and .env.example was not found` | Fixed in the current scripts — they now create `.env` themselves. Re-download the latest ZIP, or create `.env` manually with `DATABASE_URL=postgresql://postgres:YOUR_PASSWORD@127.0.0.1:5432/mail_checker`. |
| `Invalid project directory provided, no such directory: C:\mail-checker\→` | The arrow/URL from the docs was typed into the command. Run only `npm run dev` (no `→`, no URL, no file path). Anything after the command is treated as a folder name by Next.js. |
| `npm error Missing script: "dev http://localhost:3000"` | Same cause: extra text after the command. Use `npm run dev` alone. |
| `DATABASE_URL is required` | `.env` missing, or the server was started from another directory. Section 1.5. |
| Can I use a free sandbox / Vercel for port 25? | No. Serverless and code sandboxes either block egress 25 or are not persistent. Use a VPS (section 1c). |
| Probe says “Spamhaus listed” | That public IP is on Spamhaus (PBL is common for residential/dynamic ranges). Request delisting at check.spamhaus.org or move the app to a clean IP. |
| Probe green but results are “IP blocked” | The remote server refuses your session (421) — typically reputation. Lower throughput, fix rDNS/SPF, or change IP. |
| Port 25 probe fails / all results “Port 25 blocked” | Outbound port 25 is blocked. Test with `Test-NetConnection gmail-smtp-in.l.google.com -Port 25` (Windows) or `nc -vz … 25` (Linux). Move to a VPS with port 25 open — serverless hosts cannot do SMTP probing. |
| Every SMTP result “IP blocked” (421) | Your public IP is on a blocklist (often Spamhaus PBL). Request delisting, raise the cool-down, or run from a clean VPS IP. |
| “Add a valid MAIL FROM address…” | Enter a real mailbox on a domain you own with SPF; `@example.com` is intentionally rejected. |
| SMTP run seems paused | That is the cool-down after each 100 addresses (default 3 min, escalates to 3×). A countdown is shown above the table. |
| `relation "jobs" does not exist` | Run `npx drizzle-kit push` (Docker: `docker compose run --rm app npx drizzle-kit push`). |
| `ECONNREFUSED 127.0.0.1:5432` | PostgreSQL is not running: `brew services start postgresql@16` / `sudo systemctl start postgresql` / Windows Services → *postgresql-x64-16*. |
| `password authentication failed` | Wrong password in `DATABASE_URL`, or the role does not exist. Try `psql "postgresql://postgres:pw@127.0.0.1:5432/postgres"`. |
| Hosted DB: SSL / certificate error | Append `?sslmode=require` to `DATABASE_URL`. |
| Vercel 500s with DB errors | `DATABASE_URL` missing/wrong in **all** environments; redeploy. Run the schema push (4.5). |
| Downloads do nothing in a preview frame | Use **Copy CSV** or **Open in new tab** in the export panel, or send to Telegram. |
| Provider says invalid key | Open *Test & debug request* — inspect HTTP status/body. BounceZero uses `X-API-Key`; QuickEmailVerification reports errors inside HTTP 200 JSON. Check the key's IP allowlist too. |
| Telegram “chat not found” | Press **Start** in the bot chat, then **Find chat IDs**. Group ids start with `-100`. |
| Port 3000 busy | `npm run start -- -p 4000` or change the compose port mapping. |
| Forgot the `APP_PASSWORD` you set | Unset it in Vercel/`.env` (or `docker compose down` and update `.env`), then redeploy/restart. |

---

## 10. Project layout & commands

```
src/
  app/page.tsx                 server component: loads keys, presets, recent runs
  app/api/health               healthcheck (Docker/Vercel)
  app/api/jobs                 create run · fetch run · batch runner · CSV export · Telegram send
  app/api/keys, presets        provider keys (validate/delete) and saved filter presets
  app/api/integrations         Telegram settings, chat discovery, test message
  app/api/providers/test       raw provider request diagnostics
  app/api/smtp/probe           outbound port 25 readiness test
  app/api/instance             deployment descriptor (origin, node, uptime, modes)
  components/                  checker app, results panel, delivery panel, emoji background
  db/                          Drizzle client + schema (jobs, job_items, provider_keys, presets, integrations, deliveries)
  lib/                         engine (batching/throttle), providers (adapters/rotation), smtp (port 25 client),
                               dns (DoH + MX), email, filters, telegram
  proxy.ts                     optional APP_PASSWORD Basic-auth gate (Next.js 16 convention)
scripts/setup.sh|.ps1          one-command local setup (macOS/Linux · Windows)
scripts/init-db.mjs            creates the database via the pg driver (no createdb/psql needed)
scripts/codespace-setup.sh     Codespaces bootstrap (deps, PostgreSQL, .env, schema)
.devcontainer/devcontainer.json  Node 22 + forwarded port 3000 + auto setup
CODESPACES.md                  Codespaces guide, quotas and port-25 caveat
setup-windows.cmd              Windows: double-click setup
start-windows.cmd              Windows: double-click to run the app (opens the browser)
check-windows.cmd              Windows: diagnose Node/.env/database/tables
Dockerfile · docker-compose.yml · drizzle.config.ts · .env.example
.github/workflows/ci.yml       typecheck + lint + build with a throwaway Postgres
```

```bash
npm run dev          # development server (type it alone, no arguments)
npm run build        # production build
npm run start        # production server (PORT supported)
npm run lint         # ESLint
npm run typecheck    # TypeScript
npx drizzle-kit push # create/upgrade tables
node scripts/init-db.mjs # create the database (any OS, no psql needed)
npx drizzle-kit studio   # optional data browser
```

Only verify lists you are permitted to contact, and follow your provider's terms.
