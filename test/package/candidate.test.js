'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { gzipSync } = require('node:zlib');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'go-types candidate-'));

  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  function write(file, contents) {
    const target = path.join(directory, file);

    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);

    return target;
  }

  return { directory, write };
}

function helper() {
  return require('../../scripts/release-candidate');
}

function packageFixture(t) {
  const f = fixture(t);
  const metadata = { name: 'go-types', version: '2.0.0', devDependencies: {} };

  f.write('package.json', JSON.stringify(metadata));
  f.write('package-lock.json', JSON.stringify({ version: metadata.version, packages: { '': metadata } }));
  for (const name of ['test-package.js', 'consumer-tools.js']) {
    f.write('scripts/' + name, fs.readFileSync(path.join(root, 'scripts', name)));
  }

  f.write(
    'scripts/release-candidate.js',
    'module.exports=require(' + JSON.stringify(path.join(root, 'scripts/release-candidate.js')) + ');'
  );
  f.write(
    'scripts/package-layout.js',
    [
      "const path=require('node:path');",
      "const root=path.resolve(__dirname,'..');",
      "module.exports={root,packageRoot:path.join(root,'package'),artifactPath:()=>path.join(root,'candidate.tgz')};"
    ].join('\n')
  );
  f.write('scripts/exports.json', '[]');
  f.write(
    'scripts/lib/check-library-readme.cjs',
    "module.exports={checkPackage(){throw Error('reached installed checks');}};"
  );
  f.write('installed/package.json', JSON.stringify(metadata));
  f.write('installed/README.md', 'unchanged documentation');
  f.write('installed/src/runtime.js', 'module.exports=1;');
  fs.cpSync(path.join(f.directory, 'installed'), path.join(f.directory, 'package'), { recursive: true });
  const archive = f.write('candidate.tgz', gzipSync('controlled archive'));
  const marker = path.join(f.directory, 'installed.marker');
  const npm = f.write(
    'npm.cjs',
    [
      "const fs=require('node:fs'),path=require('node:path');",
      'fs.writeFileSync(' + JSON.stringify(marker) + ", 'installed');",
      'fs.cpSync(' +
        JSON.stringify(path.join(f.directory, 'installed')) +
        ",path.join(process.cwd(),'node_modules/go-types'),{recursive:true});"
    ].join('\n')
  );

  return {
    ...f,
    archive,
    marker,
    run(args) {
      const env = { ...process.env, npm_execpath: npm };

      delete env.NODE_TEST_CONTEXT;
      const result = spawnSync(process.execPath, [path.join(f.directory, 'scripts/test-package.js'), ...args], {
        cwd: f.directory,
        env,
        encoding: 'utf8',
        timeout: 15000
      });

      assert.ifError(result.error);

      return result;
    }
  };
}

test('candidate identity uses the exact supplied bytes and detects mutation', (t) => {
  const f = fixture(t);
  const bytes = gzipSync('candidate');
  const tarball = f.write('candidate.tgz', bytes);
  const expected = createHash('sha256').update(bytes).digest('hex');

  const candidate = helper().readCandidate(tarball);

  assert.deepEqual(candidate, { tarball, sha256: expected });
  assert.doesNotThrow(() => helper().assertCandidateUnchanged(candidate));
  fs.appendFileSync(tarball, 'changed');
  assert.throws(() => helper().assertCandidateUnchanged(candidate), /changed during verification/);
});

for (const invalid of ['missing', 'directory', 'empty', 'text', 'extension']) {
  test('candidate validation rejects a ' + invalid + ' archive', (t) => {
    const f = fixture(t);
    const tarball = {
      missing: path.join(f.directory, 'missing.tgz'),
      directory: f.directory,
      empty: f.write('empty.tgz', ''),
      text: f.write('text.tgz', 'not gzip'),
      extension: f.write('archive.zip', gzipSync('candidate'))
    }[invalid];

    assert.throws(() => helper().readCandidate(tarball), /ENOENT|regular file|npm \.tgz archive/);
  });
}

test('candidate comparison accepts an exact nested package copy', (t) => {
  const f = fixture(t);

  f.write('package/package.json', '{"name":"go-types"}');
  f.write('package/src/runtime.js', 'module.exports=1;');
  fs.cpSync(path.join(f.directory, 'package'), path.join(f.directory, 'installed'), { recursive: true });

  assert.doesNotThrow(() =>
    helper().comparePackage(path.join(f.directory, 'installed'), path.join(f.directory, 'package'))
  );
});

for (const difference of ['runtime bytes', 'missing file', 'extra file', 'symbolic link']) {
  test('candidate comparison rejects ' + difference + ' while manifest and documentation agree', (t) => {
    const f = fixture(t);

    f.write('package/package.json', '{"name":"go-types"}');
    f.write('package/README.md', 'unchanged documentation');
    f.write('package/src/runtime.js', 'module.exports=1;');
    const build = path.join(f.directory, 'package');
    const installed = path.join(f.directory, 'installed');

    fs.cpSync(build, installed, { recursive: true });
    if (difference === 'runtime bytes') f.write('installed/src/runtime.js', 'module.exports=2;');
    if (difference === 'missing file') fs.unlinkSync(path.join(installed, 'src/runtime.js'));
    if (difference === 'extra file') f.write('installed/extra.js', 'extra');
    if (difference === 'symbolic link')
      fs.symlinkSync(path.join(build, 'src'), path.join(installed, 'linked'), 'junction');

    assert.throws(() => helper().comparePackage(installed, build), /runtime\.js|inventory|symbolic link/);
  });
}

for (const mode of ['named', 'positional', 'source-only']) {
  test('test:package compares installed runtime bytes with the checked build using ' + mode + ' arguments', (t) => {
    const f = packageFixture(t);

    f.write('package/src/runtime.js', 'module.exports=2;');
    const args = mode === 'positional' ? [f.archive] : ['--tarball', f.archive];

    if (mode === 'source-only') args.push('--source-only');
    args.push('--compare-package', path.join(f.directory, 'package'));

    const result = f.run(args);

    assert.equal(result.status, 1);
    assert.equal(fs.existsSync(f.marker), true);
    assert.match(result.stderr, /Candidate file differs from the checked build: src[/\\]runtime\.js/);
    assert.doesNotMatch(result.stderr, /reached installed checks/);
  });
}

for (const mode of ['named', 'positional', 'default', 'source-only']) {
  test('test:package accepts ' + mode + ' selection without rebuilding or repacking', (t) => {
    const f = packageFixture(t);
    const args = mode === 'positional' ? [f.archive] : mode === 'default' ? [] : ['--tarball', f.archive];

    if (mode === 'source-only') args.push('--source-only');
    args.push('--compare-package', path.join(f.directory, 'package'));

    const result = f.run(args);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /reached installed checks/);
    assert.equal(fs.existsSync(f.marker), true);
  });
}

for (const invalid of [
  'missing',
  'invalid',
  'tarball argument',
  'comparison argument',
  'mixed archive',
  'check-files archive'
]) {
  test('test:package rejects ' + invalid + ' before installation', (t) => {
    const f = packageFixture(t);
    const args = {
      missing: ['--tarball', path.join(f.directory, 'absent.tgz')],
      invalid: ['--tarball', f.write('invalid.tgz', 'not gzip')],
      'tarball argument': ['--tarball'],
      'comparison argument': ['--tarball', f.archive, '--compare-package'],
      'mixed archive': [f.archive, '--tarball', f.archive],
      'check-files archive': ['--check-files', '--tarball', f.archive]
    }[invalid];

    const result = f.run(args);

    assert.equal(result.status, 1);
    assert.equal(fs.existsSync(f.marker), false);
  });
}

for (const location of ['package/retained.tgz', 'package/nested/retained.tgz']) {
  test('candidate preflight rejects generated-output location ' + location + ' without changing it', (t) => {
    const f = fixture(t);
    const bytes = gzipSync('retained candidate');
    const file = f.write(location, bytes);
    const candidate = helper().readCandidate(file);

    assert.throws(
      () => helper().assertCandidateOutsideBuild(candidate, path.join(f.directory, 'package')),
      /outside.*generated package directory/
    );
    assert.deepEqual(fs.readFileSync(file), bytes);
  });
}

test('candidate preflight rejects a directory alias into generated output', (t) => {
  const f = fixture(t);
  const bytes = gzipSync('retained candidate');

  f.write('package/nested/retained.tgz', bytes);
  fs.symlinkSync(path.join(f.directory, 'package'), path.join(f.directory, 'alias'), 'junction');
  const file = path.join(f.directory, 'alias/nested/retained.tgz');
  const candidate = helper().readCandidate(file);

  assert.throws(
    () => helper().assertCandidateOutsideBuild(candidate, path.join(f.directory, 'package')),
    /outside.*generated package directory/
  );
  assert.deepEqual(fs.readFileSync(file), bytes);
});

test('candidate preflight accepts safe sibling paths before and after the first build', (t) => {
  const f = fixture(t);
  const candidates = ['artifacts/retained.tgz', 'package-saved/retained.tgz', 'package.tgz'].map((file) =>
    helper().readCandidate(f.write(file, gzipSync('retained candidate')))
  );
  const destination = path.join(f.directory, 'package');

  for (const candidate of candidates) {
    assert.doesNotThrow(() => helper().assertCandidateOutsideBuild(candidate, destination));
  }

  fs.mkdirSync(destination);

  for (const candidate of candidates) {
    assert.doesNotThrow(() => helper().assertCandidateOutsideBuild(candidate, destination));
  }
});

test('candidate preflight compares the real generated directory when its parent is aliased', (t) => {
  const f = fixture(t);
  const bytes = gzipSync('retained candidate');
  const file = f.write('checkout/package/retained.tgz', bytes);

  fs.symlinkSync(path.join(f.directory, 'checkout'), path.join(f.directory, 'checkout-alias'), 'junction');
  const candidate = helper().readCandidate(file);

  assert.throws(
    () => helper().assertCandidateOutsideBuild(candidate, path.join(f.directory, 'checkout-alias/package')),
    /outside.*generated package directory/
  );
  assert.deepEqual(fs.readFileSync(file), bytes);
});
