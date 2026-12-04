'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');

function fixture(t, scripts) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'go-types verification-'));

  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  function write(name, contents) {
    const file = path.join(directory, name);

    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);

    return file;
  }

  write('package.json', '{"private":true,"type":"commonjs"}');
  for (const name of scripts) write('scripts/' + name, fs.readFileSync(path.join(root, 'scripts', name)));

  return { directory, write };
}

function runScript(file, args = [], options = {}) {
  // These are real nested CLI tests, not child tests in the outer Node runner.
  const env = { ...process.env, ...options.env };

  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, [file, ...args], {
    encoding: 'utf8',
    timeout: 15000,
    ...options,
    env
  });

  assert.ifError(result.error);

  return result;
}

function passingTest(name) {
  return "require('node:test')('" + name + "', () => require('node:assert/strict').equal(2 + 2, 4));";
}

function testFixture(t) {
  const result = fixture(t, ['test.js', 'test-completion.js']);

  result.run = (...args) => runScript(path.join(result.directory, 'scripts/test.js'), args, { cwd: os.tmpdir() });

  return result;
}

test('test runner discovers root and nested tests, excluding compile-only and consumer fixtures', (t) => {
  const f = testFixture(t);

  f.write('test/direct.test.js', passingTest('direct fixture'));
  f.write('test/compatibility/deeper/nested.test.js', passingTest('nested fixture'));
  f.write('test/types/consumer.cts', 'const compileOnly: string = "not JavaScript";');
  f.write('test/runtime/consumer.cjs', 'throw Error("consumer fixture must not be discovered");');
  f.write('test/package/entrypoints.cjs', 'throw Error("package fixture must not be discovered");');
  f.write('test/helper.js', 'throw Error("helper must not be discovered");');
  for (const folder of ['docs', 'tooling', 'package', 'types', 'runtime', 'browser', 'fixtures', 'helpers']) {
    f.write('test/' + folder + '/separate.test.js', 'throw Error("separate suite must not run");');
  }

  f.write('test/build.test.js', 'throw Error("build suite must not run");');
  for (const folder of ['temp', '.tmp', 'nested/temp', 'nested/.tmp']) {
    f.write('test/' + folder + '/playground.test.js', 'throw Error("playground must not be discovered");');
  }

  const result = f.run('--test-reporter=tap');

  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /ok \d+ - direct fixture/);
  assert.match(result.stdout, /ok \d+ - nested fixture/);
  assert.match(result.stdout, /# tests 2\b/);
});

test('test runner forwards split filter and reporter options before the selected files', (t) => {
  const f = testFixture(t);

  f.write(
    'test/options.test.js',
    passingTest('selected fixture') +
      '\nrequire("node:test")("excluded fixture", () => { throw Error("must remain filtered"); });'
  );
  const result = f.run('--test-name-pattern', '^selected fixture$', '--test-reporter', 'tap');

  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /ok \d+ - selected fixture/);
  assert.doesNotMatch(result.stdout + result.stderr, /Error: must remain filtered/);
});

test('test runner retains explicit skip reporting rather than counting skipped callbacks as passes', (t) => {
  const f = testFixture(t);

  f.write(
    'test/skips.test.js',
    passingTest('executed fixture') +
      '\nrequire("node:test")("optional fixture", {skip: "fixture capability unavailable"},' +
      ' () => { throw Error("skipped callback ran"); });'
  );
  const result = f.run('--test-reporter=tap');

  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /# SKIP fixture capability unavailable/);
  assert.match(result.stdout, /# pass 1\b/);
  assert.match(result.stdout, /# skipped 1\b/);
});

for (const [name, source, diagnostic] of [
  [
    'assertion failure',
    'require("node:test")("broken assertion", () => require("node:assert/strict").fail("fixture failure"));',
    /fixture failure/
  ],
  ['module initialisation failure', 'throw Error("fixture failed to load");', /fixture failed to load/],
  ['abrupt process exit', 'process.exit(17);', /exitCode: 17/]
]) {
  test('test runner fails for ' + name, (t) => {
    const f = testFixture(t);

    f.write('test/failure.test.js', source);
    const result = f.run('--test-reporter=tap');

    assert.notEqual(result.status, 0, 'A failed child must not produce a successful command');
    assert.match(result.stdout + result.stderr, diagnostic);
  });
}

test('test runner rejects an unknown Node option', (t) => {
  const f = testFixture(t);

  f.write('test/control.test.js', passingTest('control fixture'));
  const result = f.run('--go-types-unknown-test-option');

  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /go-types-unknown-test-option/);
});

test('test runner fails when discovery finds no test files', (t) => {
  const f = testFixture(t);

  f.write('test/helper.js', 'module.exports = {};');
  const result = f.run('--test-reporter=tap');

  assert.notEqual(result.status, 0, 'An empty suite must not masquerade as a passing baseline');
  assert.match(result.stdout + result.stderr, /No runtime test files found/);
});

test('test runner rejects a name filter that selects no cases', (t) => {
  const f = testFixture(t);

  f.write('test/control.test.js', passingTest('control fixture'));
  const result = f.run('--test-name-pattern=^intentionally absent$', '--test-reporter=tap');

  assert.notEqual(result.status, 0, 'A filter that selects no cases must fail');
  assert.match(result.stdout + result.stderr, /No runtime test cases selected/);
  assert.doesNotMatch(result.stdout, /ok \d+ - control fixture/);
});

for (const [name, source] of [
  ['empty module', 'void 0;'],
  ['module loading', 'process.exit(0);'],
  ['test callback', 'require("node:test")("unfinished", () => process.exit(0));'],
  [
    'after a completed callback',
    'const test = require("node:test");\n' +
      'test("completed", () => console.log("callback completed"));\n' +
      'test("unfinished", async () => { await new Promise(resolve => setTimeout(resolve, 25)); process.exit(0); });'
  ],
  ['cleanup hook', passingTest('completed fixture') + '\nrequire("node:test").after(() => process.exit(0));']
]) {
  test('test runner rejects missing completion during ' + name, (t) => {
    const f = testFixture(t);

    f.write('test/incomplete.test.js', source);
    f.write('test/control.test.js', passingTest('independent completed fixture'));
    const result = f.run('--test-reporter=tap');

    assert.notEqual(result.status, 0, 'Synthetic file results must not conceal incomplete callbacks');
    assert.match(result.stdout + result.stderr, /Runtime test file did not complete.*incomplete\.test\.js/);
    if (name === 'after a completed callback') assert.match(result.stdout, /callback completed/);
  });
}

test('test runner starts an independent suite inside an actual outer node:test worker', (t) => {
  const f = testFixture(t);

  f.write(
    'test/nested.test.js',
    'require("node:test")("nested callback", () => {\n' +
      'require("node:assert/strict").equal(process.env.GO_TYPES_RUNNER_MARKER, "preserved");\n' +
      'console.log("nested callback executed");\n});'
  );
  const outer = f.write(
    'outer.test.js',
    'const test = require("node:test");\n' +
      'const assert = require("node:assert/strict");\n' +
      'test("outer callback", () => {\n' +
      'assert.ok(process.env.NODE_TEST_CONTEXT, "must run in a native worker");\n' +
      'const result = require("node:child_process").spawnSync(process.execPath,\n' +
      '[require("node:path").join(__dirname, "scripts/test.js"), "--test-reporter=tap"],\n' +
      '{encoding: "utf8", env: {...process.env, GO_TYPES_RUNNER_MARKER: "preserved"}, timeout: 10000});\n' +
      'assert.ifError(result.error);\n' +
      'assert.equal(result.status, 0, result.stdout + result.stderr);\n' +
      'assert.match(result.stdout, /nested callback executed/);\n' +
      'assert.match(result.stdout, /# tests 1\\b/);\n});'
  );
  const result = runScript('--test', ['--test-reporter=tap', outer]);

  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /ok \d+ - outer callback/);
});

test('test runner preserves async and nested completion with filters across several files', (t) => {
  const f = testFixture(t);

  f.write('test/unselected.test.js', passingTest('unselected fixture'));
  f.write(
    'test/selected.test.js',
    'require("node:test")("selected fixture", async t => {\n' +
      'await t.test("nested", async () => { await new Promise(resolve => setImmediate(resolve));\n' +
      'console.log("async callback completed"); }); });'
  );
  const result = f.run('--test-name-pattern=^selected fixture$', '--test-reporter=tap');

  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /async callback completed/);
});

test('test runner preserves explicit skip-only results', (t) => {
  const f = testFixture(t);

  f.write('test/optional.test.js', 'require("node:test").skip("optional capability", () => {});');
  const result = f.run('--test-reporter=tap');

  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /# pass 0\b/);
  assert.match(result.stdout, /# skipped 1\b/);
});

test('test runner preserves reporter destinations and selected shards', (t) => {
  const f = testFixture(t);

  f.write('test/a.test.js', passingTest('first shard fixture'));
  f.write('test/b.test.js', passingTest('second shard fixture'));
  const destination = path.join(f.directory, 'output.tap');
  const result = f.run('--test-shard=1/2', '--test-reporter=tap', '--test-reporter-destination', destination);

  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(fs.readFileSync(destination, 'utf8'), /# tests 1\b/);
  assert.equal(result.stdout, '');
});

test('test runner preserves multiple reporter destinations', (t) => {
  const f = testFixture(t);

  f.write('test/control.test.js', passingTest('reporter fixture'));
  const destination = path.join(f.directory, 'output.tap');
  const result = f.run(
    '--test-reporter=tap',
    '--test-reporter-destination=' + destination,
    '--test-reporter=spec',
    '--test-reporter-destination=stdout'
  );

  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /reporter fixture/);
  assert.match(fs.readFileSync(destination, 'utf8'), /ok \d+ - reporter fixture/);
  assert.equal(result.stderr, '');
});

test('test runner preserves reporters supplied through NODE_OPTIONS', (t) => {
  const f = testFixture(t);

  f.write('test/control.test.js', passingTest('inherited reporter fixture'));
  const result = runScript(path.join(f.directory, 'scripts/test.js'), [], {
    cwd: f.directory,
    env: { NODE_OPTIONS: '--test-reporter=tap' }
  });

  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /ok \d+ - inherited reporter fixture/);
  assert.equal(result.stderr, '');
});

test('test runner preserves quoted inherited destinations and additional CLI reporters', (t) => {
  const f = testFixture(t);

  f.write('test/control.test.js', passingTest('inherited destination fixture'));
  const script = path.join(f.directory, 'scripts/test.js');
  const env = { NODE_OPTIONS: '--test-reporter tap --test-reporter-destination "output report.tap"' };
  const inherited = runScript(script, [], { cwd: f.directory, env });

  assert.equal(inherited.status, 0, inherited.stdout + inherited.stderr);
  assert.equal(inherited.stdout, '');
  assert.equal(inherited.stderr, '');
  assert.match(fs.readFileSync(path.join(f.directory, 'output report.tap'), 'utf8'), /# tests 1\b/);

  const mixed = runScript(script, ['--test-reporter=spec', '--test-reporter-destination=stdout'], {
    cwd: f.directory,
    env
  });

  assert.equal(mixed.status, 0, mixed.stdout + mixed.stderr);
  assert.match(mixed.stdout, /inherited destination fixture/);
  assert.match(fs.readFileSync(path.join(f.directory, 'output report.tap'), 'utf8'), /# tests 1\b/);
  assert.equal(mixed.stderr, '');
});

test('test runner does not count escaped quoted option text inside a name pattern', (t) => {
  const f = testFixture(t);

  f.write('test/control.test.js', passingTest('inherited "--test-reporter=unused" fixture'));
  const result = runScript(path.join(f.directory, 'scripts/test.js'), [], {
    cwd: f.directory,
    env: {
      NODE_OPTIONS: '--test-name-pattern="inherited \\"--test-reporter=unused\\" fixture" --test-reporter=tap'
    }
  });

  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /ok \d+ - inherited "--test-reporter=unused" fixture/);
  assert.equal(result.stderr, '');
});

test('test runner accepts Node underscore option aliases without inventing a reporter', (t) => {
  const f = testFixture(t);

  f.write('test/control.test.js', passingTest('underscore reporter fixture'));
  const result = f.run('--test_reporter=tap');

  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /ok \d+ - underscore reporter fixture/);
});

test('test runner preserves native rejection of destinations without reporters', (t) => {
  const f = testFixture(t);

  f.write('test/control.test.js', passingTest('invalid reporter fixture'));
  const result = f.run('--test-reporter-destination=stdout');

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /must match the number.*--test-reporter-destination/);
});

test('test runner preserves ordinary output without an explicit reporter', (t) => {
  const f = testFixture(t);

  f.write('test/control.test.js', passingTest('default reporter fixture'));
  const result = f.run();

  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /default reporter fixture/);
  assert.equal(result.stderr, '');
});

test('test runner validates completion when process isolation is explicitly disabled', (t) => {
  const f = testFixture(t);

  f.write('test/control.test.js', passingTest('shared process fixture'));
  const args = ['--experimental-test-isolation=none', '--test-reporter=tap'];
  const control = f.run(...args);

  assert.equal(control.status, 0, control.stdout + control.stderr);
  assert.match(control.stdout, /ok \d+ - shared process fixture/);

  f.write('test/control.test.js', 'process.exit(0);');
  const early = f.run(...args);

  assert.notEqual(early.status, 0, 'An early shared-process exit must fail');
  assert.match(early.stdout + early.stderr, /Runtime test run did not complete/);
});

test('test runner forwards coverage scope and enforces the requested line threshold', (t) => {
  const f = testFixture(t);

  f.write('src/covered.js', 'module.exports = true;\n');
  f.write('src/uncovered.js', 'module.exports = function () {\n  return false;\n};\n');
  f.write(
    'test/coverage.test.js',
    passingTest('coverage fixture') + '\nrequire("../src/covered"); require("../src/uncovered");'
  );
  const result = f.run(
    '--experimental-test-coverage',
    '--test-coverage-include=src/**',
    '--test-coverage-lines=100',
    '--test-reporter=tap'
  );

  assert.notEqual(result.status, 0, 'An uncalled function in loaded source must fail the requested coverage threshold');
  assert.match(result.stdout + result.stderr, /coverage.*(?:threshold|100)|(?:threshold|100).*coverage/i);
});

function consumerFixture(t) {
  const f = fixture(t, ['consumer-tools.js']);

  f.write('scripts/package-layout.js', "exports.packageRoot = require('node:path').join(__dirname, '../package');");
  f.write('package/package.json', '{"name":"go-types","main":"index.js"}');
  f.write('package/index.js', 'module.exports = { fixture: true };');

  return { ...f, tools: require(path.join(f.directory, 'scripts/consumer-tools.js')) };
}

test('consumer process runner preserves output, working directory and explicit environment', (t) => {
  const f = consumerFixture(t);
  const output = f.tools.run(
    process.execPath,
    ['-e', 'console.log(JSON.stringify({cwd: process.cwd(), marker: process.env.GO_TYPES_PROCESS_MARKER}));'],
    f.directory,
    { env: { GO_TYPES_PROCESS_MARKER: 'forwarded' } }
  );

  assert.deepEqual(JSON.parse(output), { cwd: fs.realpathSync(f.directory), marker: 'forwarded' });
});

test('consumer process runner rejects failed commands and preserves both output channels', (t) => {
  const f = consumerFixture(t);

  assert.throws(
    () =>
      f.tools.run(
        process.execPath,
        ['-e', 'console.log("fixture stdout"); console.error("fixture stderr"); process.exit(7);'],
        f.directory
      ),
    (error) =>
      /failed \(7\)/.test(error.message) && /fixture stdout/.test(error.message) && /fixture stderr/.test(error.message)
  );
});

test('consumer process runner rejects an executable that cannot be started', (t) => {
  const f = consumerFixture(t);

  assert.throws(() => f.tools.run(path.join(f.directory, 'missing-executable'), [], f.directory), { code: 'ENOENT' });
});

test('staged consumers remain alive until asynchronous work finishes and are then removed', async (t) => {
  const f = consumerFixture(t);
  let directory;
  const value = {};
  const result = await f.tools.withStagedConsumer(async (temporary) => {
    directory = temporary;
    await Promise.resolve();
    assert.deepEqual(require(path.join(temporary, 'node_modules/go-types')), { fixture: true });
    fs.writeFileSync(path.join(temporary, 'node_modules/go-types/index.js'), 'consumer-only change');

    return value;
  });

  assert.equal(result, value);
  assert.equal(fs.existsSync(directory), false);
  assert.equal(
    fs.readFileSync(path.join(f.directory, 'package/index.js'), 'utf8'),
    'module.exports = { fixture: true };'
  );
});

for (const asyncFailure of [false, true]) {
  test('staged consumers clean up after ' + (asyncFailure ? 'rejection' : 'a synchronous throw'), async (t) => {
    const f = consumerFixture(t);
    const failure = { message: 'original reason' };
    let directory;
    const check = (temporary) => {
      directory = temporary;

      if (asyncFailure) {
        return Promise.reject(failure);
      }

      throw failure;
    };

    await assert.rejects(f.tools.withStagedConsumer(check), (error) => error === failure);
    assert.equal(fs.existsSync(directory), false);
  });
}

test('staged consumer preparation rejects missing package output instead of using the source checkout', async (t) => {
  const f = consumerFixture(t);

  fs.rmSync(path.join(f.directory, 'package'), { recursive: true });
  let invoked = false;

  await assert.rejects(
    f.tools.withStagedConsumer(() => {
      invoked = true;
    }),
    /Run npm run build/
  );
  assert.equal(invoked, false);
});

for (const asyncFailure of [false, true]) {
  for (const cleanupFailure of [false, true]) {
    test(
      'staged consumer cleanup preserves falsy ' +
        (asyncFailure ? 'rejections' : 'throws') +
        (cleanupFailure ? ' when cleanup also fails' : ' after successful cleanup'),
      async (t) => {
        const f = consumerFixture(t);
        const remove = fs.rmSync;
        const cleanupError = Error('controlled cleanup failure');
        let directory;
        let attempts = 0;

        t.mock.method(fs, 'rmSync', (target, options) => {
          if (target === directory) {
            attempts++;
            if (cleanupFailure) throw cleanupError;
          }

          return remove(target, options);
        });

        for (const failure of [undefined, null, false, 0, '', NaN]) {
          const operation = f.tools.withStagedConsumer((temporary) => {
            directory = temporary;
            t.after(() => remove(temporary, { recursive: true, force: true }));
            if (asyncFailure) {
              return Promise.reject(failure);
            }

            throw failure;
          });
          const error = await operation.then(
            () => assert.fail('The original failure must not become a successful result'),
            (reason) => reason
          );

          if (cleanupFailure) {
            assert.ok(error instanceof AggregateError, 'Both failure values must be retained');
            assert.equal(error.errors.length, 2);
            assert.ok(Object.is(error.errors[0], failure));
            assert.equal(error.errors[1], cleanupError);
            assert.ok(error.message.includes(directory));
          } else {
            assert.ok(Object.is(error, failure));
            assert.equal(fs.existsSync(directory), false);
          }
        }

        assert.equal(attempts, 6);
      }
    );
  }
}

test('staged consumer cleanup failure retains its cause and recovery directory', async (t) => {
  const f = consumerFixture(t);
  const remove = fs.rmSync;
  const cleanupError = Error('controlled cleanup failure');
  let directory;

  t.mock.method(fs, 'rmSync', (target, options) => {
    if (target === directory) throw cleanupError;

    return remove(target, options);
  });

  await assert.rejects(
    f.tools.withStagedConsumer((temporary) => {
      directory = temporary;
      t.after(() => remove(temporary, { recursive: true, force: true }));

      return 42;
    }),
    (error) => error.cause === cleanupError && error.message.includes(directory)
  );
  assert.equal(fs.existsSync(directory), true);
});

test('staged consumer cleanup also preserves a preparation failure', async (t) => {
  const f = consumerFixture(t);
  const remove = fs.rmSync;
  const primaryError = Error('controlled copy failure');
  const cleanupError = Error('controlled cleanup failure');
  let directory;
  let invoked = false;

  t.mock.method(fs, 'cpSync', () => {
    throw primaryError;
  });
  t.mock.method(fs, 'rmSync', (target, options) => {
    if (path.dirname(target) === os.tmpdir() && path.basename(target).startsWith('go-types-consumer-')) {
      directory = target;
      t.after(() => remove(target, { recursive: true, force: true }));
      throw cleanupError;
    }

    return remove(target, options);
  });

  await assert.rejects(
    f.tools.withStagedConsumer(() => {
      invoked = true;
    }),
    (error) => {
      assert.ok(error instanceof AggregateError);
      assert.deepEqual(error.errors, [primaryError, cleanupError]);
      assert.ok(error.message.includes(directory));

      return true;
    }
  );
  assert.equal(invoked, false);
});

test('source-only loader resolves relative dependencies once per isolated context', (t) => {
  const f = fixture(t, ['source-test-loader.js']);

  f.write('scripts/exports.json', '["first","second"]');
  f.write('scripts/source-path.js', 'module.exports = name => "src/" + name + ".js";');
  f.write('src/first.js', 'module.exports = require("./shared/value");');
  f.write('src/second.js', 'module.exports = require("./shared/value.js");');
  f.write(
    'src/shared/value.js',
    '"use strict"; globalThis.loads = (globalThis.loads || 0) + 1; module.exports = () => 42;'
  );
  for (const folder of ['src/temp', 'src/.tmp', 'src/shared/temp', 'src/shared/.tmp']) {
    f.write(folder + '/draft.js', 'invalid JavaScript playground');
  }

  const source = require(path.join(f.directory, 'scripts/source-test-loader.js'))();

  for (let i = 0; i < 2; i++) {
    const context = {};

    vm.runInNewContext(source, context);
    assert.equal(context.goTypes.first(), 42);
    assert.equal(context.goTypes.first, context.goTypes.second);
    assert.equal(context.loads, 1);
  }
});

test('consumer process runner enforces an explicit shorter timeout', (t) => {
  const f = consumerFixture(t);

  assert.throws(
    () => f.tools.run(process.execPath, ['-e', 'setTimeout(() => {}, 500)'], f.directory, { timeout: 75 }),
    { code: 'ETIMEDOUT' }
  );
});

test('consumer process runner rejects disabled and invalid timeout values', (t) => {
  const f = consumerFixture(t);

  for (const timeout of [0, -1, 1.5, Infinity, NaN, null, '10']) {
    assert.throws(() => f.tools.run(process.execPath, ['-e', ''], f.directory, { timeout }), {
      name: 'TypeError',
      message: 'Process timeout must be a positive integer in milliseconds.'
    });
  }
});
