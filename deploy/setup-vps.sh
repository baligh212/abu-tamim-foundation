#!/usr/bin/env bash
set -euo pipefail

# Automated Ubuntu 22.04/24.04 Production Server Setup for Abu Tamim ERP + Storefront
# Usage: sudo bash deploy/setup-vps.sh erp.your-domain.com

DOMAIN="${1:-}"
if [ -z "$DOMAIN" ]; then
  echo "Usage: sudo bash deploy/setup-vps.sh <your-domain.com>"
  exit 1
fi

echo "==> 1/5 Installing Docker & Compose plugin..."
apt-get update -y
apt-get install -y ca-certificates curl gnupg ufw openssl
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi

echo "==> 2/5 Configuring UFW firewall (SSH, HTTP 80, HTTPS 443)..."
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

echo "==> 3/5 Generating production .env if missing..."
if [ ! -f .env ]; then
  JWT_VAL="$(openssl rand -hex 32)"
  PG_PASS="$(openssl rand -hex 20)"
  cat > .env <<EOF
NODE_ENV=production
PORT=3000
APP_DOMAIN=${DOMAIN}
CORS_ORIGIN=https://${DOMAIN}
LANDING_MODE=store
POSTGRES_USER=abutamim_erp
POSTGRES_PASSWORD=${PG_PASS}
POSTGRES_DB=abutamim_erp
JWT_SECRET=${JWT_VAL}
DEFAULT_BASE_CURRENCY=SAR
DEFAULT_FX_USD_TO_SAR=3.75
DEFAULT_FX_SAR_TO_YER=530
SESSION_TTL_DAYS=7
LOGIN_MAX_ATTEMPTS=5
LOGIN_LOCKOUT_MINUTES=15
EOF
  chmod 600 .env
  echo "Generated secure .env with random JWT_SECRET and POSTGRES_PASSWORD."
fi

echo "==> 4/5 Starting PostgreSQL 16 + Abu Tamim ERP + Caddy Auto-HTTPS..."
docker compose up -d --build

echo "==> 5/5 Installing daily 03:00 AM PostgreSQL backup cron job..."
mkdir -p /var/backups/abutamim-erp
CRON_CMD="0 3 * * * cd $(pwd) && docker compose exec -T postgres pg_dump -U abutamim_erp abutamim_erp | gzip > /var/backups/abutamim-erp/erp-\$(date +\%F).sql.gz && find /var/backups/abutamim-erp -mtime +14 -delete"
(crontab -l 2>/dev/null | grep -v 'abutamim-erp' || true; echo "$CRON_CMD") | crontab -

echo ""
echo "DONE! Your server is live:"
echo "  Storefront Website: https://${DOMAIN}/"
echo "  ERP Admin Portal:   https://${DOMAIN}/erp"
echo "  Health Check:       https://${DOMAIN}/api/health"
