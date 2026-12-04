'use strict';

const path = require('node:path');
const { inspect } = require('node:util');
const { root, packageRoot } = require('./package-layout');
const { run } = require('./consumer-tools');
const { readCandidate, assertCandidateOutsideBuild, assertCandidateUnchanged } = require('./release-candidate');

try {
  const args = process.argv.slice(2);
  const usage = 'Usage: node scripts/verify.js [--all] [--tarball <path>]';
  let includeBrowser = false;
  let supplied;

  for (let index = 0; index < args.length; index++) {
    const arg = args[index];

    if (arg === '--all' && !includeBrowser) includeBrowser = true;
    else if (arg === '--tarball' && supplied === undefined && args[index + 1] && !args[index + 1].startsWith('--'))
      supplied = args[++index];
    else throw Error(usage);
  }

  // Validate retained candidates before running any build or checks; never substitute another archive.
  let candidate = supplied === undefined ? undefined : readCandidate(supplied, { validateArchive: true });

  if (candidate) {
    assertCandidateOutsideBuild(candidate, packageRoot);
  }

  function phase(check) {
    if (candidate) assertCandidateUnchanged(candidate);
    check();
    if (candidate) assertCandidateUnchanged(candidate);
  }

  function runRequiredScript(command) {
    phase(() => run('npm', ['run', command, '--if-present=false'], root, { inherit: true }));
  }

  for (const command of ['lint', 'format:check']) runRequiredScript(command);
  if (candidate) runRequiredScript('build');
  else candidate = readCandidate(require('./pack-package')());
  for (const command of ['test:docs', 'coverage', 'test:build', 'test:tooling', 'test:release'])
    runRequiredScript(command);
  phase(() =>
    run(
      process.execPath,
      [
        path.join(__dirname, 'test-package.js'),
        '--tarball',
        candidate.tarball,
        '--compare-package',
        packageRoot,
        ...(includeBrowser ? ['--browser'] : [])
      ],
      root,
      // The full browser matrix needs an aggregate budget beyond individual command limits.
      { inherit: true, ...(includeBrowser ? { timeout: 600000 } : {}) }
    )
  );
  console.log('Verified tarball: ' + candidate.tarball);
  console.log('SHA-256: ' + candidate.sha256);
} catch (error) {
  console.error(inspect(error, { depth: null }));
  process.exitCode = 1;
}
