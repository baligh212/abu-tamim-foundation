#!/usr/bin/env bash
set -euo pipefail
DOMAIN="${1:-}"
if [ -z "$DOMAIN" ]; then echo "Usage: sudo bash deploy/setup-vps.sh <your-domain.com>"; exit 1; fi
apt-get update -y && apt-get install -y ca-certificates curl gnupg ufw openssl
command -v docker >/dev/null 2>&1 || curl -fsSL https://get.docker.com | sh
ufw allow 22/tcp && ufw allow 80/tcp && ufw allow 443/tcp && ufw --force enable
if [ ! -f .env ]; then
  cat > .env <<EOF
NODE_ENV=production
PORT=3000
APP_DOMAIN=${DOMAIN}
CORS_ORIGIN=https://${DOMAIN}
LANDING_MODE=store
POSTGRES_USER=abutamim_erp
POSTGRES_PASSWORD=$(openssl rand -hex 20)
POSTGRES_DB=abutamim_erp
JWT_SECRET=$(openssl rand -hex 32)
DEFAULT_BASE_CURRENCY=SAR
DEFAULT_FX_USD_TO_SAR=3.75
DEFAULT_FX_SAR_TO_YER=530
EOF
  chmod 600 .env
fi
docker compose up -d --build
mkdir -p /var/backups/abutamim-erp
CRON_CMD="0 3 * * * cd $(pwd) && docker compose exec -T postgres pg_dump -U abutamim_erp abutamim_erp | gzip > /var/backups/abutamim-erp/erp-\$(date +\%F).sql.gz && find /var/backups/abutamim-erp -mtime +14 -delete"
(crontab -l 2>/dev/null | grep -v 'abutamim-erp' || true; echo "$CRON_CMD") | crontab -
echo "LIVE: https://${DOMAIN}/ (Store) | https://${DOMAIN}/erp (Admin)"
