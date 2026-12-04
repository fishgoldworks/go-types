'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Numeric helpers bypass getNumberValue for primitives. Its two defensive
// primitive returns are not reached through those public callers on Node 22/24.
// Retain the guards and require every module to be measured, without exclusions.
const thresholds = { lines: 100, branches: 99.75, functions: 100 };
const options = [
  '--experimental-test-coverage',
  '--test-reporter=tap',
  '--test-coverage-include=src/**',
  '--test-coverage-exclude=src/**/temp/**',
  '--test-coverage-exclude=src/**/.tmp/**',
  ...Object.entries(thresholds).map(([metric, value]) => '--test-coverage-' + metric + '=' + value)
];

function sourceFiles(root, relative = 'src') {
  return fs.readdirSync(path.join(root, relative), { withFileTypes: true }).flatMap((entry) => {
    const file = path.posix.join(relative, entry.name);

    if (entry.isSymbolicLink()) throw Error('Runtime source must not be a symbolic link: ' + file);

    if (entry.isDirectory()) {
      return ['temp', '.tmp'].includes(entry.name) ? [] : sourceFiles(root, file);
    }

    return entry.isFile() && /\.(?:js|cjs|mjs)$/.test(entry.name) ? [file] : [];
  });
}

function assertCoverageInventory(report, expectedFiles) {
  if (!expectedFiles.length) throw Error('No maintained runtime source files found.');
  const start = report.lastIndexOf('# start of coverage report');
  const end = start < 0 ? -1 : report.indexOf('# end of coverage report', start);

  if (start < 0 || end < 0) throw Error('Missing or malformed coverage report.');
  const covered = new Set();
  const directories = [];
  let totals = false;

  for (const line of report.slice(start, end).split(/\r?\n/)) {
    const match = /^#( +)([^|]+?)\s+\|([^|]*)\|([^|]*)\|([^|]*)\|/.exec(line);

    if (!match) continue;
    const [, spaces, rawName, lines, branches, functions] = match;
    const name = rawName.trim();

    if (name === 'file') continue;
    const measured = [lines, branches, functions].every(
      (value) => /^\s*\d+(?:\.\d+)?\s*$/.test(value) && Number(value) >= 0 && Number(value) <= 100
    );

    if (name === 'all files') {
      if (!measured) throw Error('Missing coverage totals.');
      totals = true;
      continue;
    }

    const depth = spaces.length;

    while (directories.length && directories[directories.length - 1].depth >= depth) directories.pop();
    const fullName = [...directories.map((entry) => entry.name), name].join('/');

    if (/\.(?:js|cjs|mjs)$/.test(name)) {
      if (!measured) throw Error('Missing coverage measurements: ' + fullName);
      const branchFloor = fullName === 'src/util/getNumberValue.js' ? 86.67 : 100;

      if (Number(lines) < 100) throw Error('Incomplete line coverage: ' + fullName);
      if (Number(functions) < 100) throw Error('Incomplete function coverage: ' + fullName);
      if (Number(branches) < branchFloor) throw Error('Incomplete branch coverage: ' + fullName);
      covered.add(fullName);
    } else directories.push({ depth, name });
  }

  if (!totals) throw Error('Missing coverage totals.');
  for (const file of expectedFiles) {
    if (!covered.has(file)) throw Error('Missing source coverage entry: ' + file);
  }
}

module.exports = { options, thresholds, sourceFiles, assertCoverageInventory };
