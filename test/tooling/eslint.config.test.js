'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { ESLint } = require('eslint');

const root = path.resolve(__dirname, '../..');
const eslint = new ESLint({ cwd: root });
const scopes = [
  'src/ensureArray.js',
  'scripts/coverage.js',
  'test/ensureArray.test.js',
  'test/types/runtime-safe.cts',
  'test/types/parseJson.mts',
  'test/types/typing.ts'
];

async function lint(body, filename) {
  const [result] = await eslint.lintText('function probe(flag) {\n' + body + '\n}\n\nprobe(true);\n', {
    filePath: path.join(root, filename)
  });

  return result.messages;
}

test('conditional-return braces are enforced in runtime, tooling and tests', async () => {
  const cases = [
    'if (flag) return 1;\n\nreturn 0;',
    'if (flag)\nreturn 1;\n\nreturn 0;',
    'if (flag) return;',
    'if (flag) { return 1; } else return 0;'
  ];

  for (const filename of scopes) {
    for (const body of cases) {
      const messages = await lint(body, filename);

      assert.equal(messages.length, 1, filename + ': ' + body);
      assert.equal(messages[0].ruleId, 'no-restricted-syntax');
      assert.match(messages[0].message, /braced block/);
    }
  }
});

test('braced returns and unrelated single-statement conditionals remain valid', async () => {
  const cases = [
    'if (flag) { return 1; }\n\nreturn 0;',
    'if (flag) { return 1; } else { return 0; }',
    'if (flag) { return; }',
    'if (flag) flag = false;\n\nreturn flag;',
    "if (flag) throw new Error('stop');\n\nreturn flag;"
  ];

  for (const filename of scopes) {
    for (const body of cases) {
      assert.deepEqual(await lint(body, filename), [], filename + ': ' + body);
    }
  }
});

test('the copied shared checker alone retains its upstream conditional-return style', async () => {
  const body = 'if (flag) return 1;\n\nreturn 0;';

  assert.deepEqual(await lint(body, 'scripts/lib/check-library-readme.cjs'), []);

  const messages = await lint(body, 'scripts/lib/local-helper.cjs');

  assert.equal(messages.length, 1);
  assert.equal(messages[0].ruleId, 'no-restricted-syntax');
});

test('lint excludes reserved playgrounds and root generated output', async () => {
  for (const filename of [
    'test.js',
    'test2.js',
    'temp/draft.js',
    '.tmp/draft.js',
    'src/temp/draft.js',
    'src/nested/.tmp/draft.js',
    'test/compatibility/temp/draft.test.js',
    'test/types/.tmp/draft.cts',
    'package/index.js',
    'artifacts/candidate.js',
    '.go-types-build-control/src/isArray.js'
  ]) {
    const filePath = path.join(root, filename);

    assert.equal(await eslint.isPathIgnored(filePath), true, filename);
    assert.deepEqual(await eslint.lintText('invalid JavaScript playground', { filePath, warnIgnored: false }), []);
  }
});

test('lint still checks maintained files and nested names matching root-only exclusions', async () => {
  for (const filename of [
    'index.js',
    'index.d.ts',
    'src/isArray.js',
    'scripts/test.js',
    'test/runtime/consumer.cjs',
    'test/types/runtime-safe.cts',
    'test/package/verify.test.js',
    'test/tooling/eslint.config.test.js',
    'test/fixtures/test.js',
    'test/fixtures/test2.js',
    'test/nested/package/control.test.js',
    'test/nested/artifacts/control.test.js',
    'dist/control.js',
    'esm/control.mjs',
    'es/control.js',
    'vendor/control.js',
    '.build-control/control.js',
    '.package-control/control.js'
  ]) {
    const filePath = path.join(root, filename);

    assert.equal(await eslint.isPathIgnored(filePath), false, filename);

    const [result] = await eslint.lintText('const = invalid;', { filePath });

    assert.equal(result.fatalErrorCount, 1, filename);
  }
});
