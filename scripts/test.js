'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '..');
const separateSuites = new Set(['docs', 'tooling', 'package', 'types', 'browser', 'runtime', 'fixtures', 'helpers']);

// NODE_OPTIONS uses spaces and double quotes, with backslash escapes only
// inside quotes. Read its option names without rewriting the inherited value.
function environmentOptions(value) {
  const options = [];
  let token = '';
  let quoted = false;

  for (let index = 0; index < value.length; index++) {
    const character = value[index];

    if (quoted && character === '\\') token += value[++index];
    else if (character === '"') quoted = !quoted;
    else if (character === ' ' && !quoted) {
      if (token) options.push(token);
      token = '';
    } else token += character;
  }

  if (token) options.push(token);

  return options;
}

// Runtime tests live at test/ and in its compatibility subdirectories. Other
// responsibilities have their own commands and must not affect runtime coverage.
function discover(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const filename = path.join(directory, entry.name);

    if (entry.isDirectory()) {
      if (['temp', '.tmp'].includes(entry.name)) {
        return [];
      }

      if (directory === path.join(root, 'test') && separateSuites.has(entry.name)) {
        return [];
      }

      return discover(filename);
    }

    return entry.isFile() && entry.name.endsWith('.test.js') && filename !== path.join(root, 'test/build.test.js')
      ? [filename]
      : [];
  });
}

const tests = discover(path.join(root, 'test')).sort();

if (tests.length === 0) throw Error('No runtime test files found under test/ (expected *.test.js).');
const args = process.argv.slice(2);
const coverageIndex = args.indexOf('--coverage');
const coverage = coverageIndex < 0 ? undefined : require('./coverage');

if (coverage) args.splice(coverageIndex, 1);
const options = [...(coverage ? coverage.options : []), ...args];
const optionNames = [...environmentOptions(process.env.NODE_OPTIONS || ''), ...options].map((option) =>
  option.split('=', 1)[0].replaceAll('_', '-')
);
const reporters = optionNames.filter((option) => option === '--test-reporter');
const destinations = optionNames.filter((option) => option === '--test-reporter-destination');

// Adding a silent reporter requires explicit destinations. Keep Node's normal
// default (spec on Node 23+, otherwise spec for a terminal and TAP for a pipe).
if (reporters.length === 0 && destinations.length === 0) {
  const defaultReporter = Number(process.versions.node.split('.')[0]) >= 23 || process.stdout.isTTY ? 'spec' : 'tap';

  options.push('--test-reporter=' + defaultReporter);
}

if (reporters.length <= 1 && destinations.length === 0) options.push('--test-reporter-destination=stdout');
options.push('--test-reporter=' + pathToFileURL(path.join(__dirname, 'test-completion.js')).href);
options.push('--test-reporter-destination=stderr');

// This is an independent CLI even when invoked by an outer node:test worker.
const env = { ...process.env };

delete env.NODE_TEST_CONTEXT;
// Node options must precede the paths. TAP supplies a stable coverage inventory.
const result = spawnSync(process.execPath, ['--test', ...options, ...tests], {
  cwd: root,
  env,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
  stdio: coverage ? 'pipe' : 'inherit'
});

if (result.error) throw result.error;
if (coverage) {
  process.stdout.write(result.stdout || '');
  process.stderr.write(result.stderr || '');
}

process.exitCode = result.status ?? 1;
if (coverage && process.exitCode === 0) coverage.assertCoverageInventory(result.stdout, coverage.sourceFiles(root));
