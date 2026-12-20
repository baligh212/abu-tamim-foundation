'use strict';
const db = require('../db/client');

function httpError(status, message) {
  const err = new Error(String(message || 'طلب غير صحيح'));
  err.status = Number(status) || 400;
  return err;
}

function ah(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function txh(fn) {
  return (req, res, next) => Promise.resolve(db.tx(() => fn(req, res, next))).catch(next);
}

module.exports = { httpError, ah, txh };
