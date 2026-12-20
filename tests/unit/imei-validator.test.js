'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { luhnCheckDigit, isValidImei, isValidCondition, isValidBarcode } = require('../../server/shared/validators');
const { PHONE_CONDITIONS } = require('../../server/config/constants');

test('IMEI Luhn check digit & validation', () => {
  const base14 = '35693803564380';
  const chk = luhnCheckDigit(base14);
  assert.equal(chk, '9');
  assert.equal(isValidImei(base14 + chk), true);
  assert.equal(isValidImei('356938-03-564380-9'), true);
  assert.equal(isValidImei('356938035643800'), false);
  assert.equal(isValidImei('12345'), false);
  assert.equal(isValidImei('35693803564380A'), false);
});

test('5 Phone Conditions & Barcode validation', () => {
  assert.equal(PHONE_CONDITIONS.length, 5);
  for (const c of ['new_sealed', 'new_open_box', 'used_excellent', 'used_good', 'refurbished']) {
    assert.equal(isValidCondition(c), true);
  }
  assert.equal(isValidCondition('unknown_grade'), false);
  assert.equal(isValidBarcode('6281000012345'), true);
  assert.equal(isValidBarcode('bad barcode with spaces'), false);
});
