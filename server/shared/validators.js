'use strict';
const { PHONE_CONDITIONS, PRODUCT_TYPES, IMEI_STATUSES } = require('../config/constants');

const USERNAME_RE = /^[a-zA-Z0-9._-]{3,32}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,31}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PIN_RE = /^\d{4,6}$/;
const BARCODE_RE = /^[A-Za-z0-9._-]{3,64}$/;
const SERIAL_RE = /^[A-Za-z0-9._-]{4,64}$/;

function isValidUsername(v) { return USERNAME_RE.test(String(v || '').trim()); }
function isValidSlug(v) { return SLUG_RE.test(String(v || '').trim().toLowerCase()); }
function isValidEmail(v) { return !v || EMAIL_RE.test(String(v).trim()); }
function isValidPin(v) { return PIN_RE.test(String(v || '').trim()); }
function isStrongPassword(v) { return typeof v === 'string' && v.length >= 8 && v.length <= 128; }
function normPhone(v) { return String(v || '').replace(/\D/g, '').slice(-12); }

function luhnCheckDigit(digits14) {
  const s = String(digits14 || '').replace(/\D/g, '');
  if (s.length !== 14) return null;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    let d = Number(s[i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return String((10 - (sum % 10)) % 10);
}

function isValidImei(v) {
  const clean = String(v || '').replace(/[\s-]+/g, '');
  if (!/^\d{15}$/.test(clean)) return false;
  return luhnCheckDigit(clean.slice(0, 14)) === clean[14];
}

function normImei(v) { return String(v || '').replace(/[\s-]+/g, ''); }
function isValidBarcode(v) { const s = String(v || '').trim(); return !s || BARCODE_RE.test(s); }
function isValidSerial(v) { const s = String(v || '').trim(); return !s || SERIAL_RE.test(s); }
function isValidCondition(v) { return PHONE_CONDITIONS.includes(String(v || '').trim()); }
function isValidProductType(v) { return PRODUCT_TYPES.includes(String(v || '').trim()); }
function isValidImeiStatus(v) { return IMEI_STATUSES.includes(String(v || '').trim()); }
function roundMoney(v) { return Math.round((Number(v) || 0) * 100) / 100; }

module.exports = {
  isValidUsername, isValidSlug, isValidEmail, isValidPin, isStrongPassword, normPhone,
  luhnCheckDigit, isValidImei, normImei, isValidBarcode, isValidSerial,
  isValidCondition, isValidProductType, isValidImeiStatus, roundMoney,
};
