# Mail Checker — Handoff

Paste this into any AI assistant to continue work with full context. Verified green: `next typegen`, `tsc --noEmit`,
`eslint`, `npm run build`, `/api/health` → `{"ok":true}`.

---

## 1. Product

Email list cleaner with three verification modes plus delivery:

| Mode | What it proves | Cost / requirement |
| --- | --- | --- |
| **DNS** | syntax, MX, A/AAAA fallback, SPF, DMARC, duplicates, role, disposable, free, typos | free, instant |
| **Provider API** | provider's mailbox verdict, 10 integrations, multi-key rotation | provider credits |
| **Port 25 (SMTP)** | live `RCPT TO` answer per mailbox; catch-all detection | IP with outbound 25 open |

Workspace: summary cards, grouped filters with counts, search, saved presets, row drawer with raw JSON, run history,
CSV export (blob download + copy/open-tab fallback), **free Telegram delivery** (CSV or plain `.txt`).
All DNS/provider/SMTP traffic is server-side — no browser CORS, keys never leave the server (masks only).
Routes: `/` = app · `/api/health` · `/api/instance`. (A `/index.html` launcher and a `/checker` route were tried and
removed — the platform preview bar shows the deployment host, not the app path, so they added nothing.)

## 2. Stack

Next.js 16.4.6 (App Router, Turbopack) · React 19.2.6 · TypeScript 5.9 strict · PostgreSQL + Drizzle 0.45 /
drizzle-kit 0.31 (`pg` 8.20) · Tailwind 4 · optional Basic auth (`src/proxy.ts`, `APP_PASSWORD`) ·
raw `node:net` SMTP client (no dependency) · Telegram Bot API for delivery (email sending intentionally unused).

## 3. Layout

```
src/app/
  page.tsx  layout.tsx  globals.css
  api/health                         { ok } probe
  api/instance                       origin, appPath, env, node, commit, uptime, modes
  api/jobs                           GET list · POST create run (parse, cap, provider/keys, smtp MAIL FROM gate)
  api/jobs/[id]                      GET run + items · DELETE
  api/jobs/[id]/step                 POST run next batch  ← the UI loops on this
  api/jobs/[id]/export               GET stream CSV · POST JSON { filename, csv, rows, total, mode, filters }
  api/jobs/[id]/send                 POST filtered/all → Telegram sendDocument
  api/keys, api/keys/[id], api/keys/validate
  api/presets, api/presets/[id]
  api/integrations, api/integrations/telegram    settings · save/test/clear · PUT discover chats
  api/providers/test                 live diagnostic (URL, status, latency, body)
  api/smtp/probe                     port-25 readiness + egress IP/rDNS/Spamhaus
src/components/  checker-app · results-panel · delivery-panel · emoji-background · ui
src/lib/         engine · providers · smtp · dns · email · filters · telegram · telegram-settings ·
                 provider-meta · types
src/db/          index.ts (pool) · schema.ts
src/proxy.ts                  Basic auth when APP_PASSWORD is set (health excluded)
next.config.ts                     empty config (no redirects)
scripts/setup.ps1|setup.sh|init-db.mjs
setup-windows.cmd · start-windows.cmd · check-windows.cmd
.devcontainer/devcontainer.json · scripts/codespace-setup.sh · CODESPACES.md   (GitHub Codespaces)
Dockerfile · docker-compose.yml · drizzle.config.ts · .env.example · .github/workflows/ci.yml
README.md (operators) · HANDOFF.md (this file)
```

## 3b. GitHub Codespaces support

- `.devcontainer/devcontainer.json` — `javascript-node:22` image, 2 cores/4 GB host requirements, `forwardPorts [3000]`
  with `visibility: public` + `onAutoForward: openPreview`, `postCreateCommand: bash scripts/codespace-setup.sh`,
  `postStartCommand` restarts PostgreSQL on resume (services do not survive stop/start).
- `scripts/codespace-setup.sh` — idempotent bootstrap: Node check → `npm install` → database resolution
  (`DATABASE_URL` env/secret → existing `.env` → install local PostgreSQL, set the `postgres` password, create
  `mail_checker`) → `node scripts/init-db.mjs` → `drizzle-kit push`. Flags: `--check`, `--skip-install`.
  Generates an `APP_PASSWORD` when running inside a Codespace because the forwarded port is public.
- `CODESPACES.md` — user guide: create, public port, secrets (`DATABASE_URL`, `TELEGRAM_*`), workflow, quotas
  (**120 core-hours + 15 GB-month**, idle 30 min, **12 h max session**, deleted 30 days after stopping), and the fact
  that **port 25 is blocked on Azure egress** so SMTP mode needs a VPS. Codespaces is explicitly a dev environment,
  not a host — the forwarded URL ends when the machine stops.
- Do not make Codespaces-only assumptions in code: the app must still run with an external `DATABASE_URL` (Neon) and no
  local PostgreSQL.

---

## 4. Schema (6 tables, `npx drizzle-kit push`)

- **jobs** — `mode` (dns/api/smtp), `provider`, `provider_config` jsonb (incl. `smtp`), `key_ids`, `key_health`,
  `emails` jsonb (resumable list), `dns_cache` jsonb, `smtp_state` jsonb (catch-all domains, per-domain counters,
  MX cache, cool-down level), `counts`, `total`, `processed`, `status`, `label`, timestamps.
- **job_items** — `job_id` (cascade), `row_index`, `email`, `domain`, `category`, `data` jsonb (`EmailResult`).
- **provider_keys** — `provider`, `label`, `masked`, `secret`, `status`, `status_message`, `last_checked_at`.
- **presets** — `name`, `mode`, `filters` jsonb. **integrations** — Telegram token/chat/status.
- **deliveries** — audit of Telegram sends (`row_count`, `status`, `detail`).

## 5. Non-obvious fixes — do not regress

- **BounceZero**: `POST https://api.bouncezero.io/api/v1/verify` + **`X-API-Key`** header (not the old
  `app.bouncezero.io/api/v1/verify/single` + Bearer). Legacy fallback + base-URL override retained.
- **QuickEmailVerification**: errors arrive as **HTTP 200 with `success:"false"`** — always inspect the body.
- Adapters normalize `auth | no_credits | rate_limit | http | network | config`; `verifyWithRotation` marks dead keys
  and continues with the next.
- **Export**: client Blob download from `POST …/export` JSON; plain `<a href>` downloads are blocked in iframe previews.
- **SMTP** runs on the server, strictly serial with cool-downs (see §7) — never add concurrency.
- **Windows setup** must never require `.env.example`, `createdb`, `psql` or PATH edits:
  `setup-windows.cmd` + `scripts/setup.ps1` create `.env` and the DB (`scripts/init-db.mjs`, `pg` driver).
- Commands in docs are printed **alone** (`npm run dev`); appending `→ http://…` makes Next treat it as a directory.
- **Source ZIP download was removed** (page, archive, generator, header link). Do not reintroduce coupling between the
  running app and a downloadable bundle; the repo itself is the distribution.

## 6. Job engine (`src/lib/engine.ts`)

- `Mode = dns | api | smtp`; `MAX_EMAILS = {dns:5000, api:2000, smtp:1000}`;
  `BATCH_SIZE = {dns:30, api:10, smtp:10}` (lower on serverless).
- `POST /api/jobs` stores the list → UI loops `POST /api/jobs/[id]/step` until `done`, sleeping `nextDelayMs`.
- DNS: unique uncached domains, concurrency 6, results cached on the job.
- API: concurrency `min(keys*2, 4)`, per-row key label; invalid syntax never sent to a provider.
- SMTP: serial loop, MX from DoH (`resolveMxHosts`) cached, per-domain cap and pacing, catch-all probing,
  escalating cool-down returned to the client.
- `toSummary()` must map `mode` for all three values (bug once reported `dns` for smtp runs).

## 7. Port 25 (`src/lib/smtp.ts`)

- `smtpSession()`: TCP → 220 → `EHLO` (fallback `HELO`) → `MAIL FROM` → `RCPT TO` → `QUIT`; multi-line reply parser;
  connect 10 s / command 20 s. Verdicts: 250/251/252 accepted · 5xx rejected · 450-452 greylisted · 421 blocked ·
  no MX unreachable · else unknown. On accept, a random `zz-…@domain` probe (once per domain) detects catch-all.
- Clamps (`normalizeSmtpConfig`): port, helo, mailFrom, connect/command timeouts, `batchSize` 20–500 (100),
  `batchDelayMs` 10 s–15 min (180 s), `perDomainDelayMs` .25–15 s (1.5 s), `perDomainLimit` 3–200 (25),
  `catchAllProbe`, `escalateOnBlocks`.
- `smtpNextDelay()`: ~2.5 s between batches; **long cool-down after every 100 processed** (default 3 min, ±10% jitter);
  +10 s when a batch saw blocks; ×1.5 per cool-down level (max ×3) after 3 consecutive blocks; successes decrement.
- `POST /api/smtp/probe`: real session to `gmail-smtp-in.l.google.com:25` + egress IP (`api.ipify.org`),
  PTR via DoH, Spamhaus ZEN (`listed: true|false|null`; `null` = resolver refused). UI gates runs on a green probe
  (override available) and requires a real `MAIL FROM` (rejects `@example.com`).
- Verified with a fake MX: accepted, 550 rejected, 451 greylisted, catch-all via random mailbox, cached catch-all,
  closed port → unreachable, no-MX. Live Gmail probe returned a real 550.
- Hosting: outbound 25 blocked by DigitalOcean (25/465/587), Hetzner Cloud (liftable after 1 month + invoice), Vultr
  (ticket), AWS EC2/Lightsail (per-Region form), GCP, Azure, Scaleway, BinaryLane; open in practice on Hetzner
  dedicated, Contabo, netcup, OVH (verify first). Serverless (Vercel/Netlify/Render/Railway/Fly/Cloudflare) can never
  probe. Sandbox/preview VMs are ephemeral — testing only. Best practice: static IP, rDNS = HELO, SPF for `MAIL FROM`,
  verifier IP separate from the bulk sender.

## 8. DNS / classification / filters

- DoH Cloudflare → Google fallback (8 s). `resolveDomain()` returns MX hosts, A/AAAA fallback, SPF
  (`-all` strict, `~all` soft, `?all` neutral, `+all` permissive, multiple/missing), DMARC `_dmarc` (`reject`,
  `quarantine`, `none`, missing). `resolveMxHosts()` sorted by priority. No SMTP in DNS mode.
- `bucketOf(result, mode)` is the single source of truth for buckets. `FILTER_GROUPS` + predicate maps per mode;
  filters AND-combine, search is substring. `summarize()` builds 8 cards; `buildCsv()` adds BOM, quoting and SMTP
  columns (`smtp_status`, `smtp_code`, `smtp_host`, `smtp_latency_ms`, `smtp_detail`).
- Hygiene lists (disposable/free/role/typo) live in `src/lib/email.ts`.

## 9. Telegram (`src/lib/telegram.ts`)

Credentials from `integrations` row or `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID`. `getMe` validates, `getUpdates`
discovers chats, `sendMessage` tests, `sendDocument` uploads CSV/TXT (25 s timeout). Errors translated to actionable
text. Optional auto-send after each run (`localStorage` `elc:autoSend`). Every send logged in `deliveries`.

## 10. UI / theme

Light theme tokens in `components/ui.tsx` (`TONE_BADGE`, `TONE_DOT`, `INPUT`, `BTN_*`). Background
`emoji-background.tsx` (fixed `z-0`, pointer-events none, CSS transforms only, reduced-motion safe); content `z-10`.
Header: saved-key count, run count. Third mode card + readiness panel (probe, MAIL FROM/HELO/limits, throttle, IP
reputation), cool-down countdown banner, SMTP column + drawer, SMTP filters/cards.

## 11. Env

| Var | Required | Notes |
| --- | --- | --- |
| `DATABASE_URL` | yes | `?sslmode=require` for hosted; URL-encode password chars |
| `APP_PASSWORD` | public hosting | Basic auth except `/api/health` |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | optional | also saveable in UI |
| `BOUNCEZERO_BASE_URL` | optional | provider host override |
| `PORT` | optional | `npm run start` |
| `DATABASE_POOL_MAX` | optional | `pg` pool size per instance (default 3 when `VERCEL` is set, else 10) |

## 12. Run & deploy

```powershell
# Windows
cd C:\mail-checker
.\setup-windows.cmd        # deps, PostgreSQL service, .env, DB, tables
npm run dev                # alone — no arrow/URL — then open http://localhost:3000
```
macOS/Linux: `npm install` → `cp .env.example .env` → `node scripts/init-db.mjs` → `npx drizzle-kit push` → `npm run dev`.
Docker/VPS: `docker compose up -d --build` (auto schema push, `/api/health` healthcheck).

**Vercel + Neon (primary hosted path, retained):** Neon pooled URL (`-pooler`, `?sslmode=require`) → env vars
`DATABASE_URL` (+`APP_PASSWORD`, optional Telegram) for all environments → import repo → Deploy →
`DATABASE_URL=… npx drizzle-kit push` once locally to create tables → verify `/api/health` (returns the DB host and
latency), `/api/instance`, `/`. `BATCH_SIZE` may need lowering on Hobby.
Pooling: `src/db/index.ts` caches a `pg.Pool` on `globalThis` in **all** environments (was dev-only) with
`max = DATABASE_POOL_MAX ?? 3` when `VERCEL` is set, `idleTimeoutMillis`/`connectionTimeoutMillis` 10 s, TLS inferred
from `sslmode=require`, and a listener so idle-client errors never crash a lambda. `databaseTarget()` feeds
`/api/health`. **Port 25 is
blocked on serverless**: SMTP mode is VPS-only; DNS and provider modes work fine.
Entry points: `/` app · `/api/health` · `/api/instance`.
After moving routes or adding endpoints, `rm -rf .next` before `npm run build` (stale route manifests 404).

## 13. Error playbook

`createdb`/`bash` not recognized → Windows scripts · `cd path/to/...` placeholder → real folder with `package.json` ·
`.\setup-windows.cmd` not recognized → file absent (ZIP not extracted) · `.env is missing and .env.example was not found`
→ scripts now create `.env` · `Invalid project directory … \→` → run command alone · `password authentication failed`
→ encode password or reset via `pg_hba.conf` · `ECONNREFUSED 5432` → `Start-Service postgresql-x64-18` ·
`relation "jobs" does not exist` → `drizzle-kit push` · export silent → Copy CSV / open tab / Telegram ·
provider key rejected → *Test & debug request* · SMTP “Port 25 blocked” → host blocks egress 25 (use a VPS) ·
SMTP “IP blocked” (421) → reputation/rDNS/PBL, raise cool-down or change IP · Telegram “chat not found” → press Start
then *Find chat IDs* (`-100…` for groups).

## 14. Change map

| Goal | Where |
| --- | --- |
| New provider | `lib/providers.ts` (`validate`+`verify`, register in `IMPLEMENTATIONS`) + `lib/provider-meta.ts` |
| Limits/batches/throttle | `lib/engine.ts` (`MAX_EMAILS`, `BATCH_SIZE`, `smtpNextDelay`) + `lib/smtp.ts` defaults |
| SMTP verdicts/catch-all | `lib/smtp.ts` |
| DNS/SPF/DMARC/MX/PTR/Spamhaus | `lib/dns.ts` |
| Filters, cards, CSV | `lib/filters.ts` |
| Domain lists/typos/syntax | `lib/email.ts` |
| Telegram format/errors | `api/jobs/[id]/send/route.ts`, `lib/telegram.ts` |
| Theme/animations | `components/ui.tsx`, `app/globals.css`, `components/emoji-background.tsx` |
| Routes / deployment descriptor | `src/app/page.tsx`, `src/app/api/instance/route.ts`, `next.config.ts` |
| Auth gate | `src/proxy.ts` |

Regression gate: `npm run typecheck` → `npm run lint` → `npm run build` → `npx drizzle-kit push` (schema change) →
smoke `/api/health`, `/api/instance`, `/index.html`, a DNS run, an export, a Telegram send, and the port-25 probe.

## 15. Preview data (not source)

One demo DNS run (16 rows) and two presets are seeded; the user's own Telegram integration and deliveries exist in the
preview DB. No provider keys are seeded. A fresh install starts empty.

## 15b. Reinstalling onto an existing private host

No new npm dependencies were added for port 25 (Node `net` only); the only schema change is `jobs.smtp_state`.
Copy files over the folder (keep `.env`), then:

```bash
npm install            # no-op-ish, but keeps the lockfile honest
npx drizzle-kit push   # REQUIRED — adds jobs.smtp_state
rm -rf .next           # REQUIRED — new API routes since your last build (/api/smtp/probe, /api/instance)
npm run build
npm run start          # or pm2 restart <name> / docker compose up -d --build (auto push)
```

Verify: `curl -s host/api/health` → `{"ok":true}` · `curl -s host/api/instance` → `appPath: "/"` · open `/` and
press **Test port 25**. Remove any stale `public/downloads/`, `public/index.html` or `src/app/download/` from older copies. Existing rows are untouched by `push`; back up with
`pg_dump` if you want certainty.

## 16. Limits / next steps

DNS is signal-only; provider verdicts are third-party; SMTP needs port 25 and a clean IP; keys are plaintext in Postgres
(protect the DB, set `APP_PASSWORD`); serverless caps batch duration. Ideas: bulk provider endpoints, scheduled
re-verification, multi-user auth, cancel/resume in UI, cost estimates, SMTP retry queue for greylisted domains.
