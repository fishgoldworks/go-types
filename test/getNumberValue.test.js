'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { environment, moduleLoader } = require('./fixtures/verify-optional-apis.cjs');

const root = path.resolve(__dirname, '..');

for (const nativeBackend of [true, false]) {
  test(
    'getNumberValue preserves primitive payloads with the ' + (nativeBackend ? 'native' : 'intrinsic') + ' backend',
    () => {
      const { context } = environment([], nativeBackend);
      const load = moduleLoader(root, context);
      const nativeTypes = load('src/util/nativeTypes.js');
      const getNumberValue = load('src/util/getNumberValue.js');

      assert.equal(typeof (nativeTypes && nativeTypes.isNumberObject), nativeBackend ? 'function' : 'undefined');

      for (const value of [0, -0, 1, -1, 1.5, NaN, Infinity, -Infinity]) {
        assert.equal(getNumberValue(value), value);
        assert.equal(getNumberValue(Object(value)), value);
      }

      let coercions = 0;
      const misleading = {
        valueOf() {
          coercions++;

          return 1;
        }
      };

      assert.equal(getNumberValue(misleading), undefined);
      assert.equal(coercions, 0);
    }
  );
}
