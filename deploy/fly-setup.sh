#!/usr/bin/env bash
set -euo pipefail

# One-shot Fly.io Secrets & Persistent Deploy Helper for abu-tamim-foundation
# Usage:
#   DATABASE_URL="postgres://..." bash deploy/fly-setup.sh
#   (Or run without DATABASE_URL to configure a 1GB Fly Volume for SQLite)

APP_NAME="abu-tamim-foundation"
JWT_VAL="${JWT_SECRET:-$(openssl rand -hex 32)}"

echo "==> 1/3 Setting production secrets on Fly.io (${APP_NAME})..."
if [ -n "${DATABASE_URL:-}" ]; then
  fly secrets set --app "${APP_NAME}" \
    JWT_SECRET="${JWT_VAL}" \
    DATABASE_URL="${DATABASE_URL}" \
    CORS_ORIGIN="https://${APP_NAME}.fly.dev" \
    LANDING_MODE="store"
  echo "Configured external PostgreSQL DATABASE_URL."
else
  fly secrets set --app "${APP_NAME}" \
    JWT_SECRET="${JWT_VAL}" \
    CORS_ORIGIN="https://${APP_NAME}.fly.dev" \
    LANDING_MODE="store"
  echo "No DATABASE_URL provided. To persist SQLite across redeploys:"
  echo "  1) fly volumes create abutamim_data --app ${APP_NAME} --region fra --size 1"
  echo "  2) Uncomment [[mounts]] in fly.toml"
fi

echo "==> 2/3 Deploying v6.1.5 to Fly.io..."
fly deploy --app "${APP_NAME}"

echo "==> 3/3 Verifying /api/health..."
curl -fsS "https://${APP_NAME}.fly.dev/api/health"
echo ""
echo "LIVE:"
echo "  Storefront: https://${APP_NAME}.fly.dev/"
echo "  Admin ERP:  https://${APP_NAME}.fly.dev/erp"
echo "  Print Demo: https://${APP_NAME}.fly.dev/print?demo=1"
