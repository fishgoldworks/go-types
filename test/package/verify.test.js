'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const { gunzipSync, gzipSync } = require('node:zlib');
const { createHash } = require('node:crypto');
const { run } = require('../../scripts/consumer-tools');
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

let fixtureArchive;

function packedFixture(f) {
  if (!fixtureArchive) {
    const source = f.write('npm-package/package.json', '{"name":"go-types","version":"2.0.0"}');
    const [packed] = JSON.parse(
      run(
        'npm',
        ['pack', path.dirname(source), '--ignore-scripts', '--json', '--pack-destination', f.directory],
        f.directory
      )
    );

    fixtureArchive = fs.readFileSync(path.join(f.directory, packed.filename));
  }

  return fixtureArchive;
}

function deadlineFixture(t, { browserFailure = false, mutateStage, failureStage, requiredScripts } = {}) {
  const f = fixture(t, ['consumer-tools.js', 'verify.js']);
  const steps = path.join(f.directory, 'steps.jsonl');
  const archive = f.write('candidate.tgz', packedFixture(f));
  const original = fs.readFileSync(archive);
  const packageRoot = path.join(f.directory, 'package');
  const record = (event) => fs.appendFileSync(steps, JSON.stringify(event) + '\n');
  const npm = f.write(
    'npm.cjs',
    [
      "const fs=require('node:fs');",
      'const stage=process.argv[3];',
      'fs.appendFileSync(' + JSON.stringify(steps) + ",JSON.stringify({stage})+'\\n');",
      'if(stage===' + JSON.stringify(mutateStage) + ')fs.appendFileSync(' + JSON.stringify(archive) + ",'changed');",
      'if(stage===' + JSON.stringify(failureStage) + "){console.error('controlled gate failure');process.exit(19);}"
    ].join('\n')
  );

  f.write(
    'scripts/test-package.js',
    [
      "const fs=require('node:fs');",
      'const steps=' + JSON.stringify(steps) + ';',
      "const record=event=>fs.appendFileSync(steps,JSON.stringify(event)+'\\n');",
      "const browser=process.argv.includes('--browser');",
      "const tarball=process.argv.includes('--tarball')?process.argv[process.argv.indexOf('--tarball')+1]:process.argv[2];",
      "const compare=process.argv.includes('--compare-package')?process.argv[process.argv.indexOf('--compare-package')+1]:null;",
      "record({stage:'package',archive:tarball,browser,compare});",
      'if(' + JSON.stringify(mutateStage) + "==='package')fs.appendFileSync(tarball,'changed');",
      'if(browser && ' +
        JSON.stringify(browserFailure) +
        "){console.error('controlled browser failure');process.exit(17);}",
      "const complete=()=>record({stage:'package-complete',browser});",
      'if(browser)setTimeout(complete,2200);else complete();'
    ].join('\n')
  );
  const module = { exports: {} };
  const env = { ...process.env };

  if (requiredScripts) {
    const scripts = Object.fromEntries(
      requiredScripts.map((name) => [name, 'node ' + path.basename(npm) + ' run ' + name])
    );

    f.write('package.json', JSON.stringify({ private: true, scripts }));
    env.npm_config_if_present = 'true';
  } else env.npm_execpath = npm;

  const consumerProcess = { execPath: process.execPath, env };
  const consumerContext = vm.createContext({
    module,
    exports: module.exports,
    process: consumerProcess,
    require(name) {
      if (name === './package-layout') {
        return { packageRoot: path.join(f.directory, 'package') };
      }

      if (name === 'node:child_process') {
        return {
          spawnSync(command, args, options) {
            // Scale only this controlled fixture's boundary; the child processes and deadlines are real.
            const timeout = requiredScripts ? options.timeout : options.timeout / 100;

            return spawnSync(command, args, { ...options, timeout, stdio: 'pipe' });
          }
        };
      }

      return require(name);
    }
  });

  vm.runInContext(fs.readFileSync(path.join(f.directory, 'scripts/consumer-tools.js'), 'utf8'), consumerContext, {
    filename: path.join(f.directory, 'scripts/consumer-tools.js')
  });

  return {
    ...f,
    tools: module.exports,
    archive,
    original,
    packageRoot,
    verify(all, args = []) {
      const errors = [],
        messages = [],
        processState = {
          execPath: process.execPath,
          argv: [process.execPath, path.join(f.directory, 'scripts/verify.js'), ...(all ? ['--all'] : []), ...args]
        };
      const context = vm.createContext({
        process: processState,
        __dirname: path.join(f.directory, 'scripts'),
        console: { log: (...values) => messages.push(values.join(' ')), error: (error) => errors.push(error) },
        require(name) {
          if (name === './package-layout') {
            return { root: f.directory, packageRoot };
          }

          if (name === './release-candidate') {
            return require(path.join(root, 'scripts/release-candidate.js'));
          }

          if (name === './consumer-tools') {
            return module.exports;
          }

          if (name === './pack-package') {
            return () => {
              record({ stage: 'pack' });

              return archive;
            };
          }

          return require(name);
        }
      });

      vm.runInContext(fs.readFileSync(path.join(f.directory, 'scripts/verify.js'), 'utf8'), context, {
        filename: path.join(f.directory, 'scripts/verify.js')
      });

      return {
        status: processState.exitCode || 0,
        errors,
        messages,
        steps: (fs.existsSync(steps) ? fs.readFileSync(steps, 'utf8') : '')
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      };
    }
  };
}

test('individual consumer commands retain the default bounded deadline', (t) => {
  const f = deadlineFixture(t);

  assert.throws(() => f.tools.run(process.execPath, ['-e', 'setTimeout(() => {}, 2200)'], f.directory), {
    code: 'ETIMEDOUT'
  });
});

test('verify:all completes healthy browser work beyond an individual command deadline', (t) => {
  const f = deadlineFixture(t),
    result = f.verify(true);

  assert.equal(result.status, 0, result.errors.map(String).join('\n'));
  assert.deepEqual(result.steps, [
    { stage: 'lint' },
    { stage: 'format:check' },
    { stage: 'pack' },
    { stage: 'test:docs' },
    { stage: 'coverage' },
    { stage: 'test:build' },
    { stage: 'test:tooling' },
    { stage: 'test:release' },
    { stage: 'package', archive: f.archive, browser: true, compare: f.packageRoot },
    { stage: 'package-complete', browser: true }
  ]);
  assert.equal(result.messages.includes('Verified tarball: ' + f.archive), true);
});

test('verify keeps its standard checks and one exact archive without requesting browsers', (t) => {
  const f = deadlineFixture(t),
    result = f.verify(false);

  assert.equal(result.status, 0, result.errors.map(String).join('\n'));
  assert.deepEqual(result.steps, [
    { stage: 'lint' },
    { stage: 'format:check' },
    { stage: 'pack' },
    { stage: 'test:docs' },
    { stage: 'coverage' },
    { stage: 'test:build' },
    { stage: 'test:tooling' },
    { stage: 'test:release' },
    { stage: 'package', archive: f.archive, browser: false, compare: f.packageRoot },
    { stage: 'package-complete', browser: false }
  ]);
});

test('verify:all propagates browser failures with the extended aggregate budget', (t) => {
  const f = deadlineFixture(t, { browserFailure: true }),
    result = f.verify(true);

  assert.equal(result.status, 1);
  assert.match(String(result.errors[0]), /failed \(17\)/);
  assert.match(String(result.errors[0]), /controlled browser failure/);
  assert.equal(
    result.steps.some((step) => step.stage === 'package' && step.browser),
    true
  );
  assert.equal(
    result.messages.some((message) => message.startsWith('Verified tarball:')),
    false
  );
});

for (const all of [false, true]) {
  test(
    'retained verification ' + (all ? 'with browsers' : 'without browsers') + ' never packs or replaces the candidate',
    (t) => {
      const f = deadlineFixture(t);

      const result = f.verify(all, ['--tarball', f.archive]);

      assert.equal(result.status, 0, result.errors.map(String).join('\n'));
      assert.deepEqual(result.steps, [
        { stage: 'lint' },
        { stage: 'format:check' },
        { stage: 'build' },
        { stage: 'test:docs' },
        { stage: 'coverage' },
        { stage: 'test:build' },
        { stage: 'test:tooling' },
        { stage: 'test:release' },
        { stage: 'package', archive: f.archive, browser: all, compare: f.packageRoot },
        { stage: 'package-complete', browser: all }
      ]);
      assert.deepEqual(fs.readFileSync(f.archive), f.original);
      const digest = createHash('sha256').update(f.original).digest('hex');

      assert.equal(result.messages.includes('SHA-256: ' + digest), true);
    }
  );
}

for (const invalid of ['missing', 'invalid', 'missing argument', 'duplicate', 'unknown']) {
  test('verify rejects ' + invalid + ' retained arguments before any work', (t) => {
    const f = deadlineFixture(t);
    const args = {
      missing: ['--tarball', path.join(f.directory, 'absent.tgz')],
      invalid: ['--tarball', f.write('invalid.tgz', 'not an archive')],
      'missing argument': ['--tarball'],
      duplicate: ['--tarball', f.archive, '--tarball', f.archive],
      unknown: ['--other']
    }[invalid];

    const result = f.verify(false, args);

    assert.equal(result.status, 1);
    assert.deepEqual(result.steps, []);
    assert.equal(
      result.messages.some((message) => message.startsWith('Verified tarball:')),
      false
    );
  });
}

for (const [description, bytes] of [
  ['an incomplete gzip header', () => Buffer.from([0x1f, 0x8b, 0x08])],
  ['gzip containing text', () => gzipSync('not a tar archive')],
  ['a truncated tar', (archive) => gzipSync(gunzipSync(archive).subarray(0, 512))]
]) {
  test('verify rejects ' + description + ' before any work', (t) => {
    const f = deadlineFixture(t);
    const archive = f.write('malformed.tgz', bytes(f.original));

    const result = f.verify(false, ['--tarball', archive]);

    assert.equal(result.status, 1);
    assert.match(result.errors.map(String).join('\n'), /not valid gzip|not a valid npm tarball/);
    assert.deepEqual(result.steps, []);
  });
}

const requiredScripts = [
  'lint',
  'format:check',
  'build',
  'test:docs',
  'coverage',
  'test:build',
  'test:tooling',
  'test:release'
];

for (const missing of ['lint', 'coverage']) {
  test('verify fails when ' + missing + ' is missing despite npm if-present configuration', (t) => {
    const f = deadlineFixture(t, { requiredScripts: requiredScripts.filter((name) => name !== missing) });

    const result = f.verify(false, ['--tarball', f.archive]);

    assert.equal(result.status, 1);
    assert.match(result.errors.map(String).join('\n'), new RegExp('Missing script: "' + missing + '"'));
    assert.deepEqual(
      result.steps.map(({ stage }) => stage),
      requiredScripts.slice(0, requiredScripts.indexOf(missing))
    );
    assert.deepEqual(fs.readFileSync(f.archive), f.original);
  });
}

test('verify runs every required script with npm if-present configuration', (t) => {
  const f = deadlineFixture(t, { requiredScripts });

  const result = f.verify(false, ['--tarball', f.archive]);

  assert.equal(result.status, 0, result.errors.map(String).join('\n'));
  assert.deepEqual(
    result.steps.map(({ stage }) => stage),
    [...requiredScripts, 'package', 'package-complete']
  );
});

for (const stage of [
  'lint',
  'format:check',
  'build',
  'test:docs',
  'coverage',
  'test:build',
  'test:tooling',
  'test:release',
  'package'
]) {
  test('retained verification stops if the candidate changes during ' + stage, (t) => {
    const f = deadlineFixture(t, { mutateStage: stage });

    const result = f.verify(false, ['--tarball', f.archive]);

    assert.equal(result.status, 1);
    assert.match(result.errors.map(String).join('\n'), /changed during verification/);
    assert.equal(
      result.steps.some((step) => step.stage === 'pack'),
      false
    );
    assert.equal(
      result.messages.some((message) => message.startsWith('Verified tarball:')),
      false
    );
    const after = result.steps.slice(result.steps.findIndex((step) => step.stage === stage) + 1);

    assert.ok(after.every((step) => step.stage === 'package-complete'));
  });
}

for (const stage of [
  'lint',
  'format:check',
  'build',
  'test:docs',
  'coverage',
  'test:build',
  'test:tooling',
  'test:release'
]) {
  test('retained verification propagates ' + stage + ' failures', (t) => {
    const f = deadlineFixture(t, { failureStage: stage });

    const result = f.verify(false, ['--tarball', f.archive]);

    assert.equal(result.status, 1);
    assert.match(result.errors.map(String).join('\n'), /controlled gate failure/);
    assert.equal(result.steps.at(-1).stage, stage);
    assert.equal(
      result.messages.some((message) => message.startsWith('Verified tarball:')),
      false
    );
  });
}

for (const all of [false, true]) {
  test(
    'retained verification rejects build-owned archives before any work ' +
      (all ? 'with browsers' : 'without browsers'),
    (t) => {
      const f = deadlineFixture(t);
      const archive = f.write('package/nested/retained.tgz', f.original);

      const result = f.verify(all, ['--tarball', archive]);

      assert.equal(result.status, 1);
      assert.match(result.errors.map(String).join('\n'), /outside.*generated package directory/);
      assert.deepEqual(result.steps, []);
      assert.deepEqual(fs.readFileSync(archive), f.original);
      assert.equal(
        result.messages.some((message) => message.startsWith('Verified tarball:')),
        false
      );
    }
  );
}
