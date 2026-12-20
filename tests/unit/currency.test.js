'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const cur = require('../../server/shared/currency');
test('Base currency SAR math, USD/YER conversions & historical FX freeze', () => {
  const rates = { usdToSar: 3.75, sarToYer: 530 };
  assert.equal(cur.convert(100, 'USD', 'SAR', rates), 375);
  assert.equal(cur.convert(5300, 'YER', 'SAR', rates), 10);
  assert.equal(cur.convert(10, 'SAR', 'YER', rates), 5300);
  const laterRates = { usdToSar: 4.00, sarToYer: 600 };
  assert.equal(cur.resolveHistoricalBase(100, 'USD', 'SAR', laterRates, 3.75, 'SAR'), 375);
  assert.equal(cur.resolveHistoricalBase(100, 'USD', 'SAR', laterRates, 0, ''), 400);
});
