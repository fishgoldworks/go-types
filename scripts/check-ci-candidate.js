'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { artifactPath } = require('./package-layout');
const { readCandidate } = require('./release-candidate');

const [expected] = process.argv.slice(2);

assert.equal(process.argv.length, 3, 'Usage: node scripts/check-ci-candidate.js --record|<expected SHA-256>');
const { tarball, sha256 } = readCandidate(artifactPath());

if (expected === '--record') {
  fs.appendFileSync(process.env.GITHUB_OUTPUT, 'archive=' + tarball + '\nsha256=' + sha256 + '\n');
  console.log('Verified candidate SHA-256: ' + sha256);
} else {
  assert.match(expected, /^[a-f0-9]{64}$/, 'Expected the producer SHA-256 digest');
  assert.equal(sha256, expected, 'Candidate does not match the producer SHA-256 digest');
}
