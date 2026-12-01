# SKIMS — Deployment Guide (Netlify + AWS Lightsail)

- **Frontend** (Vite/React) → Netlify, at `https://skims-marinduque.com`
- **Backend** (Express API) → AWS Lightsail, at `https://api.skims-marinduque.com`
- **Database** → MongoDB Atlas
- **File storage** → Cloudinary (uploads never touch the server disk)
- **Email** → Gmail SMTP on port 587

The frontend calls the backend through a relative `/api` path. Netlify **proxies** `/api/*` to
`api.skims-marinduque.com` (see `netlify.toml`), so the browser stays same-origin with Netlify —
this is what keeps the `SameSite=strict` auth cookies working. Do not point the frontend directly
at the API domain unless you also change the cookies to `SameSite=none`.

Moved from Render on 2026-12-01. The Render service is suspended and `render.yaml` is gone.

---

## The server

| | |
|---|---|
| Instance | Lightsail `skims-api`, Singapore, $7 plan (1 GB RAM, 1 GB swap added) |
| OS | Debian (the Node.js blueprint — its sample app `pm2-nodeapp` is disabled) |
| Address | Static IP, with an `A` record `api` → that IP in Netlify DNS |
| Firewall | 22, 80, 443 open (IPv4 and IPv6). 80 is needed for certificate renewal. Not 5000. |
| Timezone | `Asia/Manila`, so the 08:00 reminder job fires at 08:00 Manila time |
| Code | `/opt/skims`, a clone of this repo owned by the `skims` system user |
| Secrets | `/etc/skims/backend.env`, root-owned, mode 600 |
| Service | `skims-api.service` (systemd) — restarts on crash and on reboot |
| HTTPS | Caddy, reverse-proxying `api.skims-marinduque.com` → `localhost:5000` |

The service file, Caddyfile and deploy script are in [`deploy/`](deploy/). Install them from the
checkout with `sudo install` rather than pasting: **Lightsail's browser SSH mangles multi-line
pastes** (a Caddyfile arrived as one line; a block of commands landed inside the unit file).

Logs: `journalctl -u skims-api -f`. A healthy boot prints `MongoDB Connected` and
`Email transport: SMTP via smtp.gmail.com`.

---

## Deploying a change

**Frontend:** nothing to do. Netlify builds `main` on every merge.

**Backend:** on the server,

```
sudo skims-deploy
```

It pulls `main` (fast-forward only), runs `npm ci --omit=dev`, restarts the service, waits for the
database connection, and prints the deployed commit. Or let CI run it — see below.

First time only, install the script from the checkout:

```
cd /opt/skims && sudo -u skims git pull --ff-only origin main
sudo install -m 755 /opt/skims/deploy/skims-deploy.sh /usr/local/bin/skims-deploy
```

Reinstall it the same way whenever `deploy/skims-deploy.sh` changes. The root-owned copy is what
runs, never the file in `/opt/skims`, which the `skims` user can edit.

**Check what is live** (from any machine with the repo):

```
node backend/scripts/check-deployed-build.js
```

A green CI run does not mean the server has the code — a merge reaches it only through a deploy.

---

## Automatic deploys from CI (optional)

The **Deploy backend** job in `.github/workflows/ci.yml` runs after the tests pass on a push to
`main`. Until the three secrets below exist it **skips** with a notice, and the run stays green.

It logs in as a `deploy` user whose key is locked to a single forced command, so GitHub can trigger
a deploy and nothing else. On the server:

```
sudo useradd --create-home --shell /bin/sh deploy
sudo usermod -p '*' deploy
echo 'deploy ALL=(root) NOPASSWD: /usr/local/bin/skims-deploy' | sudo tee /etc/sudoers.d/skims-deploy
sudo chmod 440 /etc/sudoers.d/skims-deploy && sudo visudo -cf /etc/sudoers.d/skims-deploy
ssh-keygen -t ed25519 -N '' -C skims-ci-deploy -f ~/skims-ci-key
sudo install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
printf 'command="sudo /usr/local/bin/skims-deploy",restrict %s\n' "$(cat ~/skims-ci-key.pub)" | sudo tee /home/deploy/.ssh/authorized_keys
sudo chown deploy:deploy /home/deploy/.ssh/authorized_keys && sudo chmod 600 /home/deploy/.ssh/authorized_keys
cat ~/skims-ci-key
```

(`usermod -p '*'` leaves the account with no password rather than a *locked* one, which some SSH
configurations refuse even for key logins.)

GitHub → Settings → Secrets and variables → Actions → **New repository secret**:

| Secret | Value |
|---|---|
| `DEPLOY_HOST` | `api.skims-marinduque.com` |
| `DEPLOY_USER` | `deploy` |
| `DEPLOY_SSH_KEY` | the whole output of `cat ~/skims-ci-key`, including the BEGIN/END lines |

Then delete the key from the server: `rm ~/skims-ci-key ~/skims-ci-key.pub`. Re-run the latest
workflow on `main` to test it.

> The deploy job this replaced SSHed in as `VPS_*` and ran `docker compose up` — which starts its
> own **unauthenticated** MongoDB — followed by the seeder, on every push. It never ran only because
> those secrets were never set. Do not restore it.

---

## Backend environment variables

`/etc/skims/backend.env`, one `KEY=value` per line:

| Variable | Value / Notes |
|---|---|
| `NODE_ENV` | `production` — enables the HTTPS redirect and blocks the seeder |
| `PORT` | `5000` — what Caddy proxies to |
| `MONGO_URI` | Atlas connection string |
| `JWT_SECRET` | `node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"` |
| `JWT_EXPIRE` | `15m` |
| `CLIENT_URL` | `https://skims-marinduque.com` — no trailing slash; drives CORS, the CSP and email links |
| `CLOUDINARY_CLOUD_NAME` / `_API_KEY` / `_API_SECRET` | from Cloudinary |
| `SMTP_HOST` | `smtp.gmail.com` |
| `SMTP_PORT` | `587` — **not 465**: the transport is created with `secure: false` |
| `SMTP_EMAIL` | the Gmail address |
| `SMTP_PASSWORD` | a Gmail **app password** |
| `FROM_EMAIL` | the same Gmail address — Gmail rewrites any other sender |
| `FROM_NAME` | `SKIMS Platform` |
| `MAX_FILE_SIZE` | `10485760` (10 MB) |

Leave out `RESEND_API_KEY` (its presence switches email to Resend), `RESEND_TO`,
`FILE_STORAGE_DRIVER` (defaults to Cloudinary; `memory` is refused in production) and `SEED_*`.

After editing: `sudo systemctl restart skims-api`.

---

## Building the server from scratch

Only needed if the instance is lost. Assumes a Lightsail Debian or Ubuntu instance with the
firewall and DNS above, and Atlas allowing the static IP.

```
sudo apt update && sudo apt -y upgrade
sudo timedatectl set-timezone Asia/Manila
sudo fallocate -l 1G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs git
sudo useradd --system --create-home --shell /usr/sbin/nologin skims
sudo mkdir -p /opt/skims && sudo chown skims:skims /opt/skims
sudo -u skims git clone https://github.com/devteam0309/skims.git /opt/skims
cd /opt/skims/backend && sudo -u skims npm ci --omit=dev
sudo mkdir -p /etc/skims && sudo nano /etc/skims/backend.env      # variables above
sudo chmod 600 /etc/skims/backend.env
sudo install -m 644 /opt/skims/deploy/skims-api.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now skims-api
sudo install -m 755 /opt/skims/deploy/skims-deploy.sh /usr/local/bin/skims-deploy
```

Caddy, from its official repository:

```
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update && sudo apt install -y caddy
sudo install -m 644 /opt/skims/deploy/Caddyfile /etc/caddy/Caddyfile
sudo systemctl enable --now caddy && sudo systemctl reload caddy
```

If Caddy fails with `address already in use` on :80, something else holds the port —
`sudo ss -ltnp | grep -E ':(80|443) '` names it. On the Node.js blueprint it was `pm2-nodeapp`.

Housekeeping: Lightsail → Snapshots → enable **automatic daily snapshots**; and on Debian enable
security updates, which it does not do by default:
`sudo apt install -y unattended-upgrades && sudo dpkg-reconfigure -plow unattended-upgrades`.

---

## Netlify — frontend env variables

**None required**, and that is the secure default. The app uses a relative `/api` base and the
proxy in `netlify.toml`; `NODE_VERSION=22` is pinned there.

> ⚠️ **Do NOT set `VITE_SHOW_QA_CREDS`** on the public Netlify site. This flag (used only for
> dev/QA builds) compiles the seeded test-account credentials *and* the internal `/ref` system
> reference page into the bundle. With the flag absent, both are stripped from the production
> build at compile time (verified: the strings are not present in `dist`).

## Seeding the production database

The seeder **deletes all collections** before inserting, so it is guarded:

- In production it refuses to run unless `SEED_CONFIRM=true`.
- Demo accounts (the shared `Admin@123` logins) are **opt-in**: they are only created when
  `SEED_DEMO=true`. By default a production seed inserts reference data (municipalities +
  barangays) and — if `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` are set — a single real
  super-admin.

⚠️ The guard keys off `NODE_ENV`, not the database. A local `.env` with `NODE_ENV=development`
pointed at Atlas is **unguarded**, and the seeder runs as soon as its file is loaded — never
`require` it to check syntax. Run `node scripts/preflight-seed.js` and
`node scripts/dump-collections.js` first.

Recommended first prod seed (reference data + your own admin, no demo logins):

```
NODE_ENV=production SEED_CONFIRM=true \
SEED_ADMIN_EMAIL=admin@yourdomain.gov.ph SEED_ADMIN_PASSWORD='<strong-unique>' \
npm run seed
```

---

## Gotchas

- **`curl localhost:5000/...` on the server returns `308 Permanent Redirect`.** That is the
  production HTTPS redirect, not a fault. Add `-H 'X-Forwarded-Proto: https'`, which is what Caddy
  sends.
- **A 502 from `api.skims-marinduque.com`** means Caddy is fine and the API is not running:
  `sudo systemctl status skims-api` and `journalctl -u skims-api -n 40`.
- **Outbound port 25 is blocked** on Lightsail; 587 is open, which is what SMTP uses.
- **Atlas allowlist:** the static IP as `/32`. Local development also connects to the same Atlas
  cluster, so removing `0.0.0.0/0` locks out the developer's PC unless its IP is added too.
- **CLIENT_URL** must exactly match the browser origin, `https://skims-marinduque.com`.
- **Proxy host:** keep `netlify.toml` in sync with the API domain, and keep `:splat` in the target
  — without it every call collapses to the backend's `/` and returns 404 "Route / not found".
- **`docker-compose.yml` is for local experiments only.** It runs its own empty MongoDB, not Atlas.
