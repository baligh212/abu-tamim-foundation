'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function loadEnvFile(filePath = path.resolve(__dirname, '..', '..', '.env')) {
  if (!fs.existsSync(filePath)) return false;
  if (typeof process.loadEnvFile === 'function') process.loadEnvFile(filePath);
  return true;
}

loadEnvFile();

const isProd = process.env.NODE_ENV === 'production';
let jwtSecret = String(process.env.JWT_SECRET || '').trim();
if (!jwtSecret) {
  if (isProd) throw new Error('JWT_SECRET is required in production (min 32 chars)');
  jwtSecret = crypto.createHash('sha256').update('dev-abu-tamim-erp-secret-' + process.cwd()).digest('hex');
}

const config = {
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd,
  port: Number(process.env.PORT) || 3000,
  jwtSecret,
  databaseUrl: String(process.env.DATABASE_URL || '').trim(),
  dataDir: path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', '..', 'data')),
  defaultBaseCurrency: String(process.env.DEFAULT_BASE_CURRENCY || 'SAR').trim().toUpperCase(),
  defaultFxUsdToSar: Number(process.env.DEFAULT_FX_USD_TO_SAR) || 3.75,
  defaultFxSarToYer: Number(process.env.DEFAULT_FX_SAR_TO_YER) || 530,
  sessionTtlDays: Math.max(1, Math.min(30, Number(process.env.SESSION_TTL_DAYS) || 7)),
  loginMaxAttempts: Math.max(3, Math.min(10, Number(process.env.LOGIN_MAX_ATTEMPTS) || 5)),
  loginLockoutMinutes: Math.max(5, Math.min(120, Number(process.env.LOGIN_LOCKOUT_MINUTES) || 15)),
  corsOrigins: String(process.env.CORS_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean),
};

module.exports = { config, loadEnvFile };
