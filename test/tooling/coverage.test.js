'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');

function fixture(t, sources, body) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'go-types-coverage-'));

  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  function write(file, text) {
    const target = path.join(directory, file);

    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  }

  for (const script of ['test.js', 'test-completion.js', 'coverage.js']) {
    const source = path.join(root, 'scripts', script);

    if (fs.existsSync(source)) write('scripts/' + script, fs.readFileSync(source));
  }

  for (const [file, source] of Object.entries(sources)) write('src/' + file, source);
  write('test/runtime.test.js', "require('node:test')('runtime fixture', () => {" + body + '});');
  const env = { ...process.env };

  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_TEST_WORKER_ID;
  const result = spawnSync(process.execPath, [path.join(directory, 'scripts/test.js'), '--coverage'], {
    cwd: os.tmpdir(),
    encoding: 'utf8',
    timeout: 30000,
    env
  });

  assert.ifError(result.error);

  return { ...result, output: result.stdout + result.stderr };
}

test('coverage measures every nested runtime file and excludes only local playground directories', (t) => {
  const result = fixture(
    t,
    {
      'a.js': 'module.exports = 42;',
      'nested/b.js': 'module.exports = 43;',
      'temp/draft.js': 'invalid playground syntax',
      'nested/.tmp/draft.js': 'invalid playground syntax'
    },
    "require('../src/a'); require('../src/nested/b');"
  );

  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /coverage report/);
});

test('coverage rejects an unloaded nested source module', (t) => {
  const result = fixture(
    t,
    { 'a.js': 'module.exports = 42;', 'nested/unloaded.js': 'module.exports = 43;' },
    "require('../src/a');"
  );

  assert.notEqual(result.status, 0);
  assert.match(result.output, /Missing source coverage entry: src\/nested\/unloaded\.js/);
});

test('coverage rejects missing measurements instead of accepting empty 100 percent totals', (t) => {
  const result = fixture(t, { 'a.js': 'module.exports = 42;' }, '');

  assert.notEqual(result.status, 0);
  assert.match(result.output, /Missing source coverage entry: src\/a\.js/);
});

test('coverage rejects an uncalled function even when all source lines execute', (t) => {
  const result = fixture(t, { 'a.js': 'module.exports = function unused() { return 42; };' }, "require('../src/a');");

  assert.notEqual(result.status, 0);
  assert.match(result.output, /function coverage.*threshold|threshold.*function coverage/i);
});

test('coverage rejects an uncovered branch even when lines and functions are complete', (t) => {
  const result = fixture(t, { 'a.js': 'module.exports = value => value ? 1 : 2;' }, "require('../src/a')(true);");

  assert.notEqual(result.status, 0);
  assert.match(result.output, /branch coverage.*threshold|threshold.*branch coverage/i);
});

function report(file, metrics = '100.00 | 100.00 | 100.00') {
  return (
    '# start of coverage report\n# src | | | |\n' +
    (file.startsWith('util/') ? '#  util | | | |\n#   ' : '#  ') +
    path.basename(file) +
    ' | ' +
    metrics +
    ' |\n# all files | 100.00 | 99.75 | 100.00 |\n# end of coverage report'
  );
}

test('coverage limits the measured branch allowance to the documented helper', () => {
  const { assertCoverageInventory } = require('../../scripts/coverage');

  assert.throws(
    () => assertCoverageInventory(report('a.js', '100 | 99 | 100'), ['src/a.js']),
    /branch coverage.*src\/a\.js/i
  );
  assert.doesNotThrow(() =>
    assertCoverageInventory(report('util/getNumberValue.js', '100 | 86.67 | 100'), ['src/util/getNumberValue.js'])
  );
  assert.throws(
    () => assertCoverageInventory(report('util/getNumberValue.js', '100 | 80 | 100'), ['src/util/getNumberValue.js']),
    /branch coverage/i
  );
});

test('coverage requires complete measurements and totals, not just file names', () => {
  const { assertCoverageInventory } = require('../../scripts/coverage');

  for (const metrics of ['100 | | 100', '100 | unknown | 100', '100 | 100 | NaN']) {
    assert.throws(
      () => assertCoverageInventory(report('a.js', metrics), ['src/a.js']),
      /Missing coverage measurements/
    );
  }

  assert.throws(
    () => assertCoverageInventory(report('a.js').replace('# all files', '# absent totals'), ['src/a.js']),
    /Missing coverage totals/
  );
  assert.throws(() => assertCoverageInventory('', ['src/a.js']), /Missing or malformed coverage report/);
  assert.throws(() => assertCoverageInventory(report('a.js'), []), /No maintained runtime source files/);
});
