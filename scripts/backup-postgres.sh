#!/usr/bin/env bash
set -euo pipefail

# Daily PostgreSQL backup helper for docker-compose.prod.yml.
# Example cron entry (03:00 daily, keeping 14 days):
#   0 3 * * * cd /path/to/RelayMesh && ./scripts/backup-postgres.sh >> /var/log/relaychat-backup.log 2>&1

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
ENV_FILE="${ENV_FILE:-.env.prod}"

mkdir -p "$BACKUP_DIR"

# Load POSTGRES_USER and POSTGRES_DB without exporting unrelated secrets.
if [[ -f "$ENV_FILE" ]]; then
  PG_USER="$(grep -E '^POSTGRES_USER=' "$ENV_FILE" | cut -d= -f2- || true)"
  PG_DB="$(grep -E '^POSTGRES_DB=' "$ENV_FILE" | cut -d= -f2- || true)"
fi
PG_USER="${PG_USER:-relaychat}"
PG_DB="${PG_DB:-relaychat}"

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/relaychat-${TIMESTAMP}.sql.gz"

docker exec relaychat-postgres pg_dump -U "$PG_USER" -d "$PG_DB" | gzip > "$OUT_FILE"
find "$BACKUP_DIR" -name 'relaychat-*.sql.gz' -type f -mtime +"$RETENTION_DAYS" -delete

echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] Backup written to ${OUT_FILE}"
