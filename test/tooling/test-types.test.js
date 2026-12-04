'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const root = path.resolve(__dirname, '../..');
const source = fs.readFileSync(path.join(root, 'scripts/test-types.js'), 'utf8');

function fixture(entry, failCompatibility) {
  const consumer = path.join(root, 'controlled-consumer');
  const installed = path.join(consumer, 'node_modules/go-types');
  const calls = [];
  const messages = [];
  const errors = [];
  const module = { exports: {} };
  const processState = { execPath: process.execPath };

  function compatibility(directory) {
    calls.push(directory);
    if (failCompatibility) {
      throw new Error('Controlled compatibility failure');
    }

    return 'Controlled compatibility matrix passed';
  }

  const requireFixture = (name) => {
    if (name === 'node:fs') {
      return {
        existsSync: () => true,
        copyFileSync() {},
        writeFileSync() {},
        readFileSync(file) {
          if (file.endsWith('tsconfig.json')) {
            return JSON.stringify({ files: [] });
          }

          if (file.endsWith('package.json')) {
            return '{}';
          }

          if (file.endsWith('runtime-safe.cts')) {
            return 'assert(true);\n';
          }

          throw new Error('Unexpected fixture read: ' + file);
        }
      };
    }

    if (name === './package-layout') {
      return { root };
    }

    if (name === './consumer-tools') {
      return {
        async withStagedConsumer(check) {
          return check(consumer);
        },
        run(command, args, cwd) {
          assert.equal(command, process.execPath);
          assert.equal(cwd, consumer);
          if (args[0] === path.join(root, 'scripts/test-types-compat.js')) {
            assert.deepEqual(Array.from(args), [args[0], '--package', installed]);

            return compatibility(args[2]);
          }

          if (args[0] === '--version') {
            return process.version;
          }

          // Compiler and emitted-consumer execution have their own integration checks.
          return '';
        }
      };
    }

    if (name === './type-alias-fixtures') {
      return () => ({ aliases: [], aliasTypes: [], esmAliasTypes: [] });
    }

    if (name === './runtime-support') {
      return require('../../scripts/runtime-support');
    }

    if (name === './test-types-compat') {
      return ({ directory }) => compatibility(directory);
    }

    return require(name);
  };

  requireFixture.main = entry === 'cli' ? module : undefined;
  vm.runInNewContext(
    source,
    {
      module,
      require: requireFixture,
      __dirname: path.join(root, 'scripts'),
      process: processState,
      console: { log: (value) => messages.push(value), error: (error) => errors.push(error) }
    },
    { filename: path.join(root, 'scripts/test-types.js') }
  );

  return { consumer, installed, calls, messages, errors, processState, verify: module.exports };
}

for (const entry of ['shared', 'cli']) {
  test(entry + ' declaration verification runs compatibility checks once against its consumer', async () => {
    const f = fixture(entry, false);
    const result = entry === 'shared' ? f.verify(f.consumer) : undefined;

    await new Promise(setImmediate);

    assert.deepEqual(f.calls, [f.installed]);
    assert.deepEqual(f.errors, []);
    const report = result || JSON.parse(f.messages[0]);

    assert.equal(report.compatibility, 'Controlled compatibility matrix passed');
  });

  test(entry + ' declaration verification propagates compatibility failures without reporting success', async () => {
    const f = fixture(entry, true);

    if (entry === 'shared') {
      assert.throws(() => f.verify(f.consumer), /Controlled compatibility failure/);
    }

    await new Promise(setImmediate);

    assert.deepEqual(f.calls, [f.installed]);
    assert.deepEqual(f.messages, []);
    if (entry === 'cli') {
      assert.equal(f.processState.exitCode, 1);
      assert.equal(f.errors.length, 1);
      assert.match(f.errors[0].message, /Controlled compatibility failure/);
    }
  });
}
