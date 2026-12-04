'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { fixture, assertPreserved } = require('../helpers/build-fixture');
const root = path.resolve(__dirname, '../..');

test('a failed rebuild cannot pack the previous package', () =>
  fixture((directory) => {
    fs.unlinkSync(path.join(directory, 'README.md'));
    const result = spawnSync(process.execPath, [path.join(directory, 'scripts/pack-package.js')], {
      cwd: directory,
      encoding: 'utf8',
      timeout: 30000,
      env: { ...process.env, NODE_PATH: path.join(root, 'node_modules') }
    });

    assertPreserved(directory, result);
    assert.ok(!fs.existsSync(path.join(directory, 'artifacts')));
  }));

test('packing the development root fails with the supported release command', () =>
  fixture((directory) => {
    const cli =
      process.env.npm_execpath || path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
    const result = spawnSync(process.execPath, [cli, 'pack', '--offline'], {
      cwd: directory,
      encoding: 'utf8',
      timeout: 30000
    });

    assert.notEqual(result.status, 0);
    assert.match(result.stdout + result.stderr, /development root is private/);
    assert.ok(!fs.readdirSync(directory).some((file) => file.endsWith('.tgz')));
  }));
