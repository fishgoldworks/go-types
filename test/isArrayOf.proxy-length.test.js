'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const T = require('..');

for (const length of [-1, 0.5, NaN, Infinity, '1', 1n, undefined, 2 ** 32]) {
  test(`invalid exposed array length: ${String(length)} (${typeof length})`, () => {
    let memberReads = 0;
    const value = new Proxy([], {
      get(target, key, receiver) {
        if (key === 'length') {
          return length;
        }

        if (key === '0') {
          memberReads++;
        }

        return Reflect.get(target, key, receiver);
      }
    });

    assert.equal(T.isArrayOf(value, 'number'), false);
    assert.equal(memberReads, 0, 'Array members must not be read before validating length');
  });
}

test('array content validation reads a valid proxy length once and then its member', () => {
  let lengthReads = 0;
  let memberReads = 0;
  const value = new Proxy([1], {
    get(target, key, receiver) {
      if (key === 'length') lengthReads++;
      if (key === '0') memberReads++;

      return Reflect.get(target, key, receiver);
    }
  });

  assert.equal(T.isArrayOf(value, 'number'), true);
  assert.equal(lengthReads, 1);
  assert.equal(memberReads, 1);
});
