#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${APP_DIR:-/home/basuki/infra-manager}"
MIRROR_DIR="${MIRROR_DIR:-/home/basuki/git-clone/infra-manager}"
BRANCH="${BRANCH:-main}"
LOG_DIR="${LOG_DIR:-$APP_DIR/logs}"
STATUS_FILE="${STATUS_FILE:-$LOG_DIR/deploy-status.json}"
LOCK_FILE="${LOCK_FILE:-/tmp/infra-manager-deploy.lock}"
FORCE_DEPLOY="${FORCE_DEPLOY:-0}"

mkdir -p "$LOG_DIR"

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "[deploy] Another deployment is already running."
  exit 1
fi

STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
OLD_HEAD="$(git -C "$APP_DIR" rev-parse --short HEAD 2>/dev/null || echo unknown)"
NEW_HEAD="$OLD_HEAD"
CURRENT_STEP="Inisialisasi"

write_status() {
  local state="$1"
  local step="$2"
  local err="${3:-}"
  local finished_at="${4:-}"
  node -e '
    const fs = require("fs");
    const data = {
      state: process.argv[1],
      step: process.argv[2],
      error: process.argv[3] || null,
      startedAt: process.argv[4],
      finishedAt: process.argv[5] || null,
      fromCommit: process.argv[6],
      toCommit: process.argv[7],
      pid: process.pid,
    };
    fs.writeFileSync(process.argv[8], JSON.stringify(data, null, 2));
  ' "$state" "$step" "$err" "$STARTED_AT" "$finished_at" "$OLD_HEAD" "$NEW_HEAD" "$STATUS_FILE"
}

on_error() {
  local exit_code=$?
  local finished_at
  finished_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  write_status "error" "$CURRENT_STEP" "Deploy gagal pada tahap: $CURRENT_STEP (exit $exit_code)" "$finished_at" || true
  echo "[deploy] FAILED at step: $CURRENT_STEP (exit $exit_code)"
  exit "$exit_code"
}
trap on_error ERR

echo "[deploy] Starting production deploy in $APP_DIR (branch: $BRANCH)"
write_status "running" "Memeriksa status git"

if [[ -n "$(git -C "$APP_DIR" status --porcelain)" ]]; then
  echo "[deploy] Working tree is dirty. Aborting."
  CURRENT_STEP="Working tree tidak bersih (ada perubahan lokal)"
  false
fi

CURRENT_STEP="Mengambil update dari origin/$BRANCH"
write_status "running" "$CURRENT_STEP"
git -C "$APP_DIR" fetch origin "$BRANCH"

OLD_FULL="$(git -C "$APP_DIR" rev-parse HEAD)"
TARGET_FULL="$(git -C "$APP_DIR" rev-parse "origin/$BRANCH")"

if [[ "$OLD_FULL" == "$TARGET_FULL" && "$FORCE_DEPLOY" != "1" ]]; then
  echo "[deploy] Already up-to-date at $OLD_HEAD."
  write_status "success" "Sudah versi terbaru ($OLD_HEAD)" "" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  exit 0
fi

CURRENT_STEP="Pull fast-forward origin/$BRANCH"
write_status "running" "$CURRENT_STEP"
git -C "$APP_DIR" pull --ff-only origin "$BRANCH"
NEW_HEAD="$(git -C "$APP_DIR" rev-parse --short HEAD)"
CHANGED_FILES="$(git -C "$APP_DIR" diff --name-only "$OLD_FULL" "$TARGET_FULL")"
echo "[deploy] Updated $OLD_HEAD -> $NEW_HEAD"
echo "[deploy] Changed files:"
echo "$CHANGED_FILES"

if echo "$CHANGED_FILES" | grep -qE '^backend/package(-lock)?\.json$'; then
  CURRENT_STEP="Install dependensi backend"
  write_status "running" "$CURRENT_STEP"
  (cd "$APP_DIR/backend" && npm ci --omit=dev)
fi

if echo "$CHANGED_FILES" | grep -qE '^backend/prisma/schema\.prisma$'; then
  CURRENT_STEP="Backup & migrasi database Prisma"
  write_status "running" "$CURRENT_STEP"
  if [[ -f "$APP_DIR/backend/.env" ]]; then
    DB_URL="$(grep -E '^DATABASE_URL=' "$APP_DIR/backend/.env" | head -n1 | cut -d= -f2- | tr -d '"'\''')"
    if [[ -n "$DB_URL" ]] && command -v pg_dump >/dev/null 2>&1; then
      pg_dump "$DB_URL" > "$LOG_DIR/backup-pre-deploy-$(date +%Y%m%d-%H%M%S).sql" || true
    fi
  fi
  (cd "$APP_DIR/backend" && npx prisma generate && npx prisma db push)
fi

if echo "$CHANGED_FILES" | grep -qE '^frontend/package(-lock)?\.json$'; then
  CURRENT_STEP="Install dependensi frontend"
  write_status "running" "$CURRENT_STEP"
  (cd "$APP_DIR/frontend" && npm ci --legacy-peer-deps)
fi

if echo "$CHANGED_FILES" | grep -qE '^frontend/'; then
  CURRENT_STEP="Build frontend produksi"
  write_status "running" "$CURRENT_STEP"
  (cd "$APP_DIR/frontend" && npm run build)
  CURRENT_STEP="Restart infra-frontend"
  write_status "running" "$CURRENT_STEP"
  pm2 restart infra-frontend
fi

if [[ -d "$MIRROR_DIR/.git" ]]; then
  CURRENT_STEP="Sinkronisasi mirror repo"
  write_status "running" "$CURRENT_STEP"
  git -C "$MIRROR_DIR" pull --ff-only origin "$BRANCH" || true
fi

if echo "$CHANGED_FILES" | grep -qE '^backend/'; then
  CURRENT_STEP="Restart infra-backend"
  write_status "running" "$CURRENT_STEP"
  pm2 restart infra-backend
  healthy=0
  for _ in $(seq 1 15); do
    if curl -sf http://127.0.0.1:6000/api/health >/dev/null; then
      healthy=1
      break
    fi
    sleep 1
  done
  [[ "$healthy" == "1" ]]
fi

write_status "success" "Update selesai ($OLD_HEAD -> $NEW_HEAD)" "" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "[deploy] Completed successfully: $OLD_HEAD -> $NEW_HEAD"
