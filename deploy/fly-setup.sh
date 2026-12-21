#!/usr/bin/env bash
set -euo pipefail
APP_NAME="abu-tamim-foundation"
JWT_VAL="${JWT_SECRET:-$(openssl rand -hex 32)}"
if [ -n "${DATABASE_URL:-}" ]; then
  fly secrets set --app "${APP_NAME}" JWT_SECRET="${JWT_VAL}" DATABASE_URL="${DATABASE_URL}" CORS_ORIGIN="https://${APP_NAME}.fly.dev" LANDING_MODE="store"
else
  fly secrets set --app "${APP_NAME}" JWT_SECRET="${JWT_VAL}" CORS_ORIGIN="https://${APP_NAME}.fly.dev" LANDING_MODE="store"
fi
fly deploy --app "${APP_NAME}"
curl -fsS "https://${APP_NAME}.fly.dev/api/health"
echo ""
