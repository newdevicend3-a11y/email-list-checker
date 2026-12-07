# GitHub Codespaces instead of Vercel

Short answer: **yes for developing and testing, no for hosting.** Codespaces gives you a real Linux machine with
Node 22 and PostgreSQL in the browser, free within GitHub's monthly quota, but its forwarded URL dies when the
Codespace stops, it caps sessions at 12 hours, and Azure's network blocks port 25. Use it as your workbench; keep
Vercel (web app) or a VPS (port 25) for anything that must stay online.

| Need | Codespaces | Vercel | VPS (Docker) |
| --- | --- | --- | --- |
| Write/run/test code anywhere | ✅ excellent | ⚠️ preview builds only | ✅ |
| Persistent public URL | ❌ (stops with the machine) | ✅ | ✅ |
| Database included | ✅ local PostgreSQL (ephemeral) | ❌ Neon required | ✅ container |
| Free tier | 120 core-hours + 15 GB-month (≈60 h on 2-core) | generous hobby | no (≈$4–6/mo) |
| Port 25 verification | ❌ blocked (Azure egress) | ❌ blocked | ✅ if provider allows |
| Telegram delivery / DNS / provider APIs | ✅ | ✅ | ✅ |

---

## 1. Create the Codespace

1. Push the project to a **private** GitHub repository (see README §4.3 for the `git` commands).
2. On the repo page: **Code ▾ → Codespaces → Create codespace on main**
   (or <https://github.com/codespaces> → *New codespace*).
3. Machine size: **2-core / 8 GB** is plenty. `devcontainer.json` requests 2 cores / 4 GB / 16 GB storage.
4. Wait for the container to finish. `.devcontainer/devcontainer.json` runs `scripts/codespace-setup.sh` automatically:
   installs dependencies, provisions local PostgreSQL, creates the `mail_checker` database, writes `.env`, pushes the schema.
5. When it finishes, the terminal prints **Setup complete** plus your app password (Basic auth). Copy that password.

If the terminal scrolled past, re-run the bootstrap any time:

```bash
bash scripts/codespace-setup.sh
bash scripts/codespace-setup.sh --check          # diagnostics only
bash scripts/codespace-setup.sh --skip-install   # faster re-run
```

## 2. Start the app and get a URL

```bash
npm run dev        # type it alone, nothing after it
```

Then in the **Ports** panel (bottom of VS Code / *Ports* tab in the browser):

1. Find **3000** (labelled *Mail Checker*).
2. Right-click → **Port Visibility → Public** (it is created as public by `portsAttributes`, but verify).
3. Open the forwarded URL: `https://<codespace-name>-3000.app.github.dev`.

The app asks for credentials because `.env` has `APP_PASSWORD`; any username + the printed password works.

> **Public means public.** Anyone with that URL can use your instance and spend provider credits. Keep `APP_PASSWORD`
> set, and delete the Codespace when you are done experimenting.

## 3. Connecting your data

- **Fresh start:** the bootstrap already created a `mail_checker` database inside the Codespace. Add provider keys and
  Telegram in the UI as usual.
- **Bring your existing data:** point `DATABASE_URL` at your real database (Neon, Supabase, or a tunnel to your PC).
  Set it as a Codespaces secret so it survives container rebuilds:
  **GitHub → Settings → Codespaces → Secrets → New secret** → name `DATABASE_URL`, paste the connection string, then
  grant it to this repository. Re-run `bash scripts/codespace-setup.sh --skip-install`.
- Local PostgreSQL inside a Codespace lives on the Codespace disk: it survives stop/start, but is deleted with the
  Codespace (default retention: 30 days after last use). Treat it as disposable; keep real data in Neon or a backup.

## 4. Port 25 in Codespaces

Codespaces VMs run on Azure, which blocks outbound port 25 on most subscription types. Expect **Port 25 mode** to report
*Port 25 blocked*. That is the platform, not the app. Confirm in one click: **Port 25 → Test port 25 on this server**.
DNS mode and all provider APIs work fine. For real SMTP probing, run this same repo on a VPS with port 25 open
(README §1c) — the two instances can share one Neon database if you want a single view of the results.

## 5. Cost and lifecycle (know this before relying on it)

| Fact | Value |
| --- | --- |
| Free compute (personal Free plan) | **120 core-hours/month** ≈ 60 hours on a 2-core machine |
| Free storage | 15 GB-month (a stopped Codespace still counts until deleted) |
| Idle timeout | **30 min** default (5 min – 4 h in settings) |
| Maximum session | **12 hours**, then it stops even while active |
| Retention | stopped Codespaces are deleted after **30 days** by default |
| Compute price beyond quota | $0.18/h (2-core), doubling per size step |
| Overage without a payment method | usage is blocked until the quota resets |

Practical consequence: a Codespace is not an "always-on" link. If you need the checker reachable 24/7, deploy it
(Vercel + Neon for the UI/API, or a VPS for everything including port 25).

## 6. Day-to-day workflow

```bash
git pull                 # get the latest code
bash scripts/codespace-setup.sh --skip-install   # only after dependency/schema changes
npm run dev

npm run typecheck && npm run lint && npm run build   # before pushing
git add -A && git commit -m "…" && git push
```

PostgreSQL does not auto-start on resume; `postStartCommand` starts it for you. If a run fails with
`ECONNREFUSED 127.0.0.1:5432`, run `sudo service postgresql start` and retry.

## 7. When to choose what

- **Codespaces** — you want to write, debug, test lists, or try a provider key from any device (even a Chromebook).
- **Vercel + Neon** — you want a stable URL to bookmark and use daily, without maintaining a server.
- **VPS + Docker** — you need **port 25** SMTP verification, or you want everything (app + database) in one place.

They combine well: keep the database in Neon, develop in Codespaces, host the UI on Vercel, and run the port-25
verifier on a small VPS that points at the same `DATABASE_URL`.
