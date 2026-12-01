#!/bin/sh
# Deploy the SKIMS backend on the Lightsail server: pull main, install, restart, verify.
#
# Installed as /usr/local/bin/skims-deploy, owned by root (see DEPLOYMENT.md). Run it by hand with
#   sudo skims-deploy
# or let the CI "Deploy backend" job run it over SSH as the `deploy` user, whose key can run
# nothing else.
#
# It is the root-owned COPY that runs, never this file in /opt/skims: the repo checkout belongs to
# the `skims` user, and a root-run script that user could edit would hand it root. After changing
# this file, reinstall it:  sudo install -m 755 /opt/skims/deploy/skims-deploy.sh /usr/local/bin/skims-deploy
#
# The frontend is not deployed here — Netlify builds it from main on its own.
set -eu

APP=/opt/skims

echo "==> Pulling main"
cd "$APP"
sudo -u skims git fetch --quiet origin main
# Fast-forward only: if someone edited files on the server, stop rather than overwrite them.
sudo -u skims git merge --ff-only --quiet origin/main

echo "==> Installing backend dependencies"
cd "$APP/backend"
sudo -u skims npm ci --omit=dev --no-audit --no-fund

echo "==> Restarting skims-api"
START=$(date '+%Y-%m-%d %H:%M:%S')
systemctl restart skims-api

# The API starts listening before MongoDB connects, and exits if the connection fails about 30s
# later. So /api/health alone would pass a deploy that is about to crash — wait for the database.
echo "==> Waiting for the database connection"
i=0
until journalctl -u skims-api --since "$START" --no-pager | grep -q "MongoDB Connected"; do
  i=$((i + 1))
  if [ "$i" -ge 45 ]; then
    echo "!! skims-api did not connect to MongoDB within 45s. Recent log:" >&2
    journalctl -u skims-api --since "$START" --no-pager -n 30 >&2
    exit 1
  fi
  sleep 1
done

# Production redirects plain-HTTP requests to HTTPS; this header is what Caddy sends.
curl -fsS -H 'X-Forwarded-Proto: https' http://localhost:5000/api/health
echo
echo "==> Deployed: $(sudo -u skims git -C "$APP" log --oneline -1)"
