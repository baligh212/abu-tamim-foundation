'use strict';
const { CURRENCY_LABELS } = require('../config/constants');
const { config } = require('../config/env');

function normCurrency(v, fallback = 'SAR') {
  const c = String(v || fallback).trim().toUpperCase();
  return CURRENCY_LABELS[c] ? c : fallback;
}
async function getCurrencyConfig(db) {
  const rows = await db.all("SELECT key, value FROM settings WHERE key IN ('base_currency','fx_usd_to_sar','fx_sar_to_yer')");
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const baseCurrency = normCurrency(map.base_currency || config.defaultBaseCurrency, 'SAR');
  const usdToSar = Number(map.fx_usd_to_sar) > 0 ? Number(map.fx_usd_to_sar) : config.defaultFxUsdToSar;
  const sarToYer = Number(map.fx_sar_to_yer) > 0 ? Number(map.fx_sar_to_yer) : config.defaultFxSarToYer;
  return { baseCurrency, rates: { usdToSar, sarToYer, usdToYer: Math.round(usdToSar * sarToYer * 100) / 100 } };
}
function toSar(amount, currency, rates) {
  const a = Number(amount) || 0, c = normCurrency(currency, 'SAR');
  if (c === 'SAR') return a;
  if (c === 'USD') return a * rates.usdToSar;
  if (c === 'YER') return a / rates.sarToYer;
  return a;
}
function convert(amount, from, to, rates) {
  const f = normCurrency(from, 'SAR'), t = normCurrency(to, 'SAR');
  if (f === t) return Math.round((Number(amount) || 0) * 100) / 100;
  const inSar = toSar(amount, f, rates);
  if (t === 'SAR') return Math.round(inSar * 100) / 100;
  if (t === 'USD') return Math.round((inSar / rates.usdToSar) * 100) / 100;
  if (t === 'YER') return Math.round((inSar * rates.sarToYer) * 100) / 100;
  return Math.round(inSar * 100) / 100;
}
function rateBetween(from, to, rates) {
  const f = normCurrency(from, 'SAR'), t = normCurrency(to, 'SAR');
  if (f === t) return 1;
  const inSar = toSar(1, f, rates);
  if (t === 'SAR') return Math.round(inSar * 1000000000000) / 1000000000000;
  if (t === 'USD') return Math.round((inSar / rates.usdToSar) * 1000000000000) / 1000000000000;
  if (t === 'YER') return Math.round((inSar * rates.sarToYer) * 1000000000000) / 1000000000000;
  return 1;
}
async function snapshotAmount(db, amount, currency) {
  const cfg = await getCurrencyConfig(db);
  const origCur = normCurrency(currency, cfg.baseCurrency);
  const rate = rateBetween(origCur, cfg.baseCurrency, cfg.rates);
  return { currency: origCur, amount: Math.round((Number(amount) || 0) * 100) / 100, fx_rate_at_txn: rate, base_currency: cfg.baseCurrency, base_amount: Math.round((Number(amount) || 0) * rate * 100) / 100 };
}
function resolveHistoricalBase(amount, currency, targetBase, rates, histRate, histBase) {
  const a = Number(amount) || 0, b = normCurrency(targetBase, 'SAR');
  if (Number(histRate) > 0 && normCurrency(histBase, b) === b) return Math.round(a * Number(histRate) * 100) / 100;
  return convert(a, currency, b, rates);
}
module.exports = { CURRENCY_LABELS, normCurrency, getCurrencyConfig, toSar, convert, rateBetween, snapshotAmount, resolveHistoricalBase };
