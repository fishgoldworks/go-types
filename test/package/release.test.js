'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

// Run real npm first, then damage only its fresh staged output at the process boundary.
function corruptPackedArchive() {
  const fs = require('node:fs');
  const path = require('node:path');
  const zlib = require('node:zlib');
  const childProcess = require('node:child_process');
  const spawn = childProcess.spawnSync;

  childProcess.spawnSync = function (command, args, options) {
    const result = spawn(command, args, options);
    const destination = args.indexOf('--pack-destination');
    const mode = process.env.PACK_FIXTURE_CORRUPTION;

    if (destination < 0 || result.status !== 0 || !mode) {
      return result;
    }

    const report = JSON.parse(result.stdout);
    const filename = path.join(args[destination + 1], report[0].filename);
    const archive = fs.readFileSync(filename);
    let damaged;

    if (mode === 'gzip-header') damaged = Buffer.from([0x1f, 0x8b]);
    else if (mode === 'gzip-truncated') damaged = archive.subarray(0, archive.length - 6);
    else if (mode === 'gzip-crc') {
      damaged = Buffer.from(archive);
      damaged[damaged.length - 8] ^= 0xff;
    } else if (mode === 'not-tar') damaged = zlib.gzipSync('not a tar archive');
    else if (mode === 'report-inventory') report[0].files[0].path = 'missing.js';
    else if (mode === 'report-size') report[0].files[0].size++;
    else {
      const tar = zlib.gunzipSync(archive);
      const entries = [];
      let offset = 0;

      while (tar[offset] !== 0) {
        const size = Number.parseInt(tar.subarray(offset + 124, offset + 136).toString('ascii'), 8);
        const end = offset + 512 + Math.ceil(size / 512) * 512;

        entries.push({ offset, size, end });
        offset = end;
      }

      const first = entries[0];

      if (mode === 'header-checksum') tar[0] ^= 1;
      else if (mode === 'missing-end') damaged = zlib.gzipSync(tar.subarray(0, offset));
      else if (mode === 'truncated-entry') damaged = zlib.gzipSync(tar.subarray(0, first.end - 512));
      else if (mode === 'duplicate-entry') damaged = zlib.gzipSync(Buffer.concat([tar.subarray(0, first.end), tar]));
      else if (mode === 'missing-entry') damaged = zlib.gzipSync(tar.subarray(first.end));
      else if (mode === 'identity') {
        const entry = entries.find(({ offset: start }) =>
          tar
            .subarray(start, start + 100)
            .toString('utf8')
            .startsWith('package/package.json\0')
        );
        const start = entry.offset + 512;
        const manifest = tar.subarray(start, start + entry.size).toString('utf8');

        tar.write(manifest.replace('go-types', 'no-types'), start);
      } else {
        if (mode === 'path') {
          tar.fill(0, 0, 100);
          tar.write('package/../outside.js');
        } else if (mode === 'symlink') tar[156] = 50;
        else if (mode === 'invalid-size') tar.write('99999999999\0', 124);
        else throw Error('Unknown archive corruption: ' + mode);
        tar.fill(32, 148, 156);
        const checksum = tar.subarray(0, 512).reduce((total, byte) => total + byte, 0);

        tar.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148);
      }

      if (!damaged) damaged = zlib.gzipSync(tar);
    }

    if (damaged) fs.writeFileSync(filename, damaged);
    result.stdout = JSON.stringify(report);

    return result;
  };
}

test('an explicit missing tarball fails instead of silently repacking the checkout', () => {
  const missing = path.join(os.tmpdir(), 'go-types-missing-' + process.pid + '.tgz');
  const result = spawnSync(process.execPath, [path.join(__dirname, '../../scripts/test-package.js'), missing], {
    cwd: path.resolve(__dirname, '../..'),
    encoding: 'utf8',
    timeout: 120000
  });

  assert.notEqual(result.status, 0);
  assert.ok((result.stdout + result.stderr).includes(missing));
});

// Isolate the packing/cleanup phase with a small build fixture. Actual bundling
// and replacement are covered by test/build.test.js, not this fixture.
function packFixture(check) {
  const root = path.resolve(__dirname, '../..');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'go-types-pack-lifecycle-'));

  try {
    fs.mkdirSync(path.join(directory, 'scripts'));
    for (const file of [
      'pack-package.js',
      'packed-archive.js',
      'package-layout.js',
      'consumer-tools.js',
      'verify.js',
      'release-candidate.js'
    ]) {
      fs.copyFileSync(path.join(__dirname, '../../scripts', file), path.join(directory, 'scripts', file));
    }

    fs.copyFileSync(path.join(root, 'package.json'), path.join(directory, 'package.json'));
    fs.writeFileSync(
      path.join(directory, 'scripts/build.js'),
      `
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const metadata = require(path.join(root, 'package.json'));
if (process.env.PACK_FIXTURE_BUILD_FAIL === '1') {
  console.error('Fixture build failed');
  process.exit(23);
}
fs.mkdirSync(path.join(root, 'package'), { recursive: true });
fs.writeFileSync(path.join(root, 'package', 'package.json'),
  process.env.PACK_FIXTURE_INVALID === '1' ? '{invalid json' :
  JSON.stringify({ name: metadata.name, version: metadata.version, main: 'index.js', files: ['index.js'] }));
fs.writeFileSync(path.join(root, 'package', 'index.js'), 'module.exports = 42;\\n');
`
    );
    fs.writeFileSync(
      path.join(directory, 'cleanup.cjs'),
      `
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const remove = fs.rmSync;
if (process.env.PACK_FIXTURE_STRUCTURED === '1') {
  require('./scripts/consumer-tools').run = function () {
    throw Object.assign(new AggregateError([
      new AggregateError([
        new Error('Fixture nested error', {
          cause: Object.assign(new Error('Fixture nested cause'), { code: 'NESTED_CAUSE_CODE' })
        })
      ], 'Fixture nested aggregate')
    ], 'Fixture structured failure', { cause: new Error('Fixture aggregate cause') }), {
      committed: true,
      recoveryDirectory: path.join(__dirname, 'recovery'),
      tarball: path.join(__dirname, 'candidate.tgz')
    });
  };
}
fs.rmSync = function (target, options) {
  if (process.env.PACK_FIXTURE_CLEANUP_FAIL === '1' &&
      path.dirname(target) === path.join(__dirname, 'artifacts') &&
      path.basename(target).startsWith('.pack-')) {
    throw Object.assign(new Error('Fixture cleanup denied at ' + target), { code: 'EACCES' });
  }
  return remove(target, options);
};
` +
        '(' +
        corruptPackedArchive.toString() +
        ')();\n'
    );
    const pack = (env = {}, script = 'pack-package.js') =>
      spawnSync(
        process.execPath,
        ['--require', path.join(directory, 'cleanup.cjs'), path.join(directory, 'scripts', script)],
        { cwd: directory, encoding: 'utf8', timeout: 30000, env: { ...process.env, ...env } }
      );

    check(directory, pack);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

function preserveTarball(directory) {
  const target = require(path.join(directory, 'scripts/package-layout.js')).artifactPath();

  fs.mkdirSync(path.dirname(target));
  fs.writeFileSync(target, 'previous archive');

  return target;
}

test('packing replaces the prior tarball only after a successful real npm pack', () =>
  packFixture((directory, pack) => {
    const target = preserveTarball(directory);
    const result = pack();

    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(JSON.parse(result.stdout).tarball, target);
    assert.equal(fs.readFileSync(target).subarray(0, 2).toString('hex'), '1f8b');
    assert.deepEqual(fs.readdirSync(path.dirname(target)), [path.basename(target)]);
  }));

for (const mode of [
  'gzip-header',
  'gzip-truncated',
  'gzip-crc',
  'not-tar',
  'header-checksum',
  'missing-end',
  'truncated-entry',
  'duplicate-entry',
  'missing-entry',
  'identity',
  'path',
  'symlink',
  'invalid-size',
  'report-inventory',
  'report-size'
]) {
  test('packing rejects ' + mode + ' without replacing the previous archive', () =>
    packFixture((directory, pack) => {
      const target = preserveTarball(directory);
      const result = pack({ PACK_FIXTURE_CORRUPTION: mode });

      assert.ifError(result.error);
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(result.stderr, /Packed archive/);
      assert.equal(fs.readFileSync(target, 'utf8'), 'previous archive');
      assert.deepEqual(fs.readdirSync(path.dirname(target)), [path.basename(target)]);
    })
  );
}

test('packing retains archive validation and cleanup failures together', () =>
  packFixture((directory, pack) => {
    const target = preserveTarball(directory);
    const result = pack({ PACK_FIXTURE_CORRUPTION: 'gzip-crc', PACK_FIXTURE_CLEANUP_FAIL: '1' });

    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Packed archive/);
    assert.match(result.stderr, /incorrect data check/);
    assert.match(result.stderr, /Fixture cleanup denied/);
    assert.match(result.stderr, /AggregateError/);
    const stage = fs.readdirSync(path.dirname(target)).find((name) => name.startsWith('.pack-'));

    assert.ok(stage);
    assert.ok(result.stderr.includes(path.join(path.dirname(target), stage)));
    assert.equal(fs.readFileSync(target, 'utf8'), 'previous archive');
  }));

for (const script of ['pack-package.js', 'verify.js']) {
  test(script + ' CLI preserves nested errors and recovery fields', () =>
    packFixture((directory, pack) => {
      const result = pack({ PACK_FIXTURE_STRUCTURED: '1' }, script);

      assert.ifError(result.error);
      assert.equal(result.status, 1);
      for (const message of [
        'AggregateError',
        'Fixture structured failure',
        'Fixture nested error',
        'Fixture nested cause',
        'Fixture nested aggregate',
        'NESTED_CAUSE_CODE',
        'Fixture aggregate cause',
        'committed: true',
        'recoveryDirectory:',
        'tarball:'
      ])
        assert.ok(result.stderr.includes(message), result.stderr);
      for (const name of ['recovery', 'candidate.tgz']) {
        assert.ok(result.stderr.includes(path.join(directory, name).replace(/\\/g, '\\\\')), result.stderr);
      }
    })
  );
}

test('packing propagates npm failure and cleans staging without overwriting the old tarball', () =>
  packFixture((directory, pack) => {
    const target = preserveTarball(directory);
    const result = pack({ PACK_FIXTURE_INVALID: '1' });

    assert.ifError(result.error);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /EJSONPARSE/);
    assert.equal(fs.readFileSync(target, 'utf8'), 'previous archive');
    assert.deepEqual(fs.readdirSync(path.dirname(target)), [path.basename(target)]);
  }));

test('packing reports both the original failure and a cleanup failure', () =>
  packFixture((directory, pack) => {
    const target = preserveTarball(directory);
    const result = pack({ PACK_FIXTURE_INVALID: '1', PACK_FIXTURE_CLEANUP_FAIL: '1' });

    assert.ifError(result.error);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /EJSONPARSE/, 'The npm failure must not be masked by cleanup');
    assert.match(result.stderr, /Fixture cleanup denied/);
    assert.match(result.stderr, /AggregateError/);
    const stage = fs.readdirSync(path.dirname(target)).find((name) => name.startsWith('.pack-'));

    assert.ok(stage);
    assert.ok(result.stderr.includes(path.join(path.dirname(target), stage)));
    assert.equal(fs.readFileSync(target, 'utf8'), 'previous archive');
  }));

test('packing fails visibly if only final staging cleanup fails', () =>
  packFixture((directory, pack) => {
    const result = pack({ PACK_FIXTURE_CLEANUP_FAIL: '1' });

    assert.ifError(result.error);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Fixture cleanup denied/);
    const target = require(path.join(directory, 'scripts/package-layout.js')).artifactPath();

    assert.equal(fs.readFileSync(target).subarray(0, 2).toString('hex'), '1f8b');
  }));

test('packing does not reach npm or cleanup after its build fails', () =>
  packFixture((directory, pack) => {
    const target = preserveTarball(directory);
    const result = pack({ PACK_FIXTURE_BUILD_FAIL: '1', PACK_FIXTURE_CLEANUP_FAIL: '1' });

    assert.ifError(result.error);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Fixture build failed/);
    assert.doesNotMatch(result.stderr, /Fixture cleanup denied/);
    assert.equal(fs.readFileSync(target, 'utf8'), 'previous archive');
    assert.deepEqual(fs.readdirSync(path.dirname(target)), [path.basename(target)]);
  }));

test('stale packaged documentation fails with a bounded file-specific diagnostic', () => {
  const root = path.resolve(__dirname, '../..');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'go-types-stale-docs-'));

  try {
    for (const file of [
      'scripts',
      'src',
      'docs',
      'package.json',
      'package-lock.json',
      'index.d.ts',
      'LICENSE.md',
      'CHANGELOG.md'
    ]) {
      fs.cpSync(path.join(root, file), path.join(directory, file), { recursive: true });
    }

    // Keep a valid README so the shared structure check reaches the stale-byte
    // assertion. The verifier must still report only its path, never a Buffer diff.
    fs.copyFileSync(path.join(root, 'README.md'), path.join(directory, 'README.md'));
    const stage = fs.mkdtempSync(path.join(directory, '.go-types-build-docs-'));

    fs.cpSync(path.join(directory, 'src'), path.join(stage, 'src'), {
      recursive: true,
      filter: (source) => !['temp', '.tmp'].includes(path.basename(source))
    });
    const { consumerFiles } = require('../../scripts/package-layout');

    for (const file of consumerFiles) {
      fs.mkdirSync(path.dirname(path.join(stage, file)), { recursive: true });
      fs.copyFileSync(path.join(directory, file), path.join(stage, file));
    }

    const { run } = require('../../scripts/consumer-tools');

    run(process.execPath, ['-e', 'require("./scripts/generate-entries.js")(' + JSON.stringify(stage) + ')'], directory);
    const packed = JSON.parse(
      run('npm', ['pack', stage, '--offline', '--ignore-scripts', '--json', '--pack-destination', directory], directory)
    )[0];

    fs.appendFileSync(path.join(directory, 'README.md'), 'Canonical content changed.\n');
    const result = spawnSync(
      process.execPath,
      [path.join(directory, 'scripts/test-package.js'), path.join(directory, packed.filename), '--source-only'],
      { cwd: directory, encoding: 'utf8', timeout: 30000, maxBuffer: 1024 * 1024, env: process.env }
    );

    assert.ifError(result.error);
    assert.equal(result.signal, null);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Packaged documentation bytes: README\.md/);
    assert.doesNotMatch(result.stderr, /Buffer\(\d+\)/, 'The verifier must not render a per-byte Buffer diff');
    assert.ok(result.stderr.length < 4000, 'The diagnostic should name the file without dumping its contents');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

function sourceOnlyFixture(check) {
  const root = path.resolve(__dirname, '../..');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'go-types-source-only-'));

  try {
    fs.mkdirSync(path.join(directory, 'scripts'));
    for (const file of ['generate-entries.js', 'package-layout.js', 'source-path.js', 'exports.json']) {
      fs.copyFileSync(path.join(__dirname, '../../scripts', file), path.join(directory, 'scripts', file));
    }

    fs.copyFileSync(path.join(root, 'package.json'), path.join(directory, 'package.json'));
    const stage = fs.mkdtempSync(path.join(directory, '.go-types-build-source-'));

    fs.cpSync(path.join(root, 'src'), path.join(stage, 'src'), {
      recursive: true,
      filter: (source) => !['temp', '.tmp'].includes(path.basename(source))
    });
    for (const file of require('../../scripts/package-layout').consumerFiles) {
      fs.mkdirSync(path.dirname(path.join(stage, file)), { recursive: true });
      fs.copyFileSync(path.join(root, file), path.join(stage, file));
    }

    const { run } = require('../../scripts/consumer-tools');

    run(process.execPath, ['-e', 'require("./scripts/generate-entries.js")(' + JSON.stringify(stage) + ')'], directory);
    assert.equal(fs.existsSync(path.join(stage, 'dist')), false);
    const packed = JSON.parse(
      run('npm', ['pack', stage, '--offline', '--ignore-scripts', '--json', '--pack-destination', directory], directory)
    )[0];

    return check(directory, path.join(directory, packed.filename));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

test('source-only package verification succeeds without generated bundles', () =>
  sourceOnlyFixture((directory, archive) => {
    const root = path.resolve(__dirname, '../..');
    const { run } = require('../../scripts/consumer-tools');
    const result = JSON.parse(
      run(
        process.execPath,
        [path.join(__dirname, '../../scripts/test-package.js'), archive, '--source-only'],
        root,
        // The verifier starts its own node:test runner; do not inherit this worker's internal context.
        { env: { NODE_TEST_CONTEXT: undefined, NODE_TEST_WORKER_ID: undefined } }
      )
    );

    assert.equal(result.mode, 'source-only');
    assert.equal(result.bundleBytes, undefined);
    assert.ok(result.declarationChecks.bundleImports > 0, 'Source-only checks still compile bundle declarations');
    for (const runtime of result.runtimeChecks) {
      assert.deepEqual(runtime.commonjs.formats, ['commonjs']);
    }
  }));

for (const [label, primary, cleanup] of [
  ['primary-only', true, false],
  ['cleanup-only', false, true],
  ['combined', true, true]
]) {
  test('installed consumer cleanup reports ' + label + ' failures through the real command', () =>
    sourceOnlyFixture((directory, archive) => {
      const preload = path.join(directory, 'consumer-failures.cjs');
      const attempts = path.join(directory, 'cleanup-attempts.jsonl');

      fs.writeFileSync(
        preload,
        `
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const read = fs.readFileSync;
const remove = fs.rmSync;
os.tmpdir = () => __dirname;
fs.readFileSync = function (file, ...args) {
  if (${primary} && String(file).replaceAll('\\\\', '/').endsWith('/node_modules/go-types/package.json')) {
    throw Error('PRIMARY_CONSUMER_CHECK_FAILED');
  }
  return read.call(this, file, ...args);
};
fs.rmSync = function (target, ...args) {
  if (path.dirname(target) === __dirname && path.basename(target).startsWith('go-types-package-')) {
    fs.appendFileSync(${JSON.stringify(attempts)}, JSON.stringify(target) + '\\n');
    if (${cleanup}) throw Error('CONSUMER_CLEANUP_FAILED');
  }
  return remove.call(this, target, ...args);
};
`
      );
      const env = { ...process.env };

      delete env.NODE_TEST_CONTEXT;
      delete env.NODE_TEST_WORKER_ID;
      const result = spawnSync(
        process.execPath,
        ['--require', preload, path.join(__dirname, '../../scripts/test-package.js'), archive, '--source-only'],
        { cwd: path.resolve(__dirname, '../..'), env, encoding: 'utf8', timeout: 180000, maxBuffer: 1024 * 1024 }
      );

      assert.ifError(result.error);
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.equal(result.stderr.includes('PRIMARY_CONSUMER_CHECK_FAILED'), primary, result.stderr);
      assert.equal(result.stderr.includes('CONSUMER_CLEANUP_FAILED'), cleanup, result.stderr);
      const removed = fs.readFileSync(attempts, 'utf8').trim().split('\n').map(JSON.parse);

      assert.equal(removed.length, 1, 'The owned consumer directory must have one cleanup attempt');
      assert.equal(path.dirname(removed[0]), directory);
      assert.equal(fs.existsSync(removed[0]), cleanup);
      if (cleanup) assert.ok(result.stderr.includes(removed[0]), 'Report the directory that could not be removed');
      if (primary && cleanup) assert.match(result.stderr, /AggregateError/);
      if (!primary) assert.equal(JSON.parse(result.stdout).mode, 'source-only', 'Verification must finish first');
    })
  );
}
