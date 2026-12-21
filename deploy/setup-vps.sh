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
EOF
  chmod 600 .env
fi
docker compose up -d --build
