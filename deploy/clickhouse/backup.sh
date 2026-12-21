#!/usr/bin/env bash
# Optional nightly backup of the ClickHouse database to S3-compatible storage
# (e.g. Cloudflare R2). This is a backup copy only — the app always reads the
# VPS's local disk. Reads BACKUP_S3_* from deploy/clickhouse/.env.
#   crontab:  30 1 * * *  /path/to/bazaar-sync/deploy/clickhouse/backup.sh >> /var/log/clickhouse-bazaar/backup.log 2>&1
set -euo pipefail
cd "$(dirname "$0")"
set -a; source ./.env; set +a
: "${BACKUP_S3_URL:?set BACKUP_S3_URL in deploy/clickhouse/.env}"
: "${BACKUP_S3_KEY:?set BACKUP_S3_KEY}"
: "${BACKUP_S3_SECRET:?set BACKUP_S3_SECRET}"
STAMP="$(date -u +%Y-%m-%d)"
docker exec -i bazaar-clickhouse clickhouse-client \
  --user "${CLICKHOUSE_USER:-bazaar}" --password "${CLICKHOUSE_PASSWORD}" \
  --query "BACKUP DATABASE bazaar_sync TO S3('${BACKUP_S3_URL}/${STAMP}', '${BACKUP_S3_KEY}', '${BACKUP_S3_SECRET}')"
echo "backup ${STAMP} done"
