'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { packageRoot } = require('./package-layout');

function run(command, argv, cwd, { inherit = false, env = {}, timeout = 180000 } = {}) {
  if (!Number.isSafeInteger(timeout) || timeout <= 0)
    throw new TypeError('Process timeout must be a positive integer in milliseconds.');
  if (command === 'npm') {
    const cli =
      process.env.npm_execpath || path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');

    if (!fs.existsSync(cli)) throw Error('Run this command through npm so its CLI can be located.');
    command = process.execPath;
    argv = [cli, ...argv];
  }

  const result = spawnSync(command, argv, {
    cwd,
    encoding: 'utf8',
    timeout,
    stdio: inherit ? 'inherit' : 'pipe',
    env: { ...process.env, ...env, npm_config_audit: 'false', npm_config_fund: 'false' }
  });

  if (result.error) throw result.error;
  if (result.status !== 0)
    throw Error(
      command +
        ' ' +
        argv.join(' ') +
        ' failed (' +
        result.status +
        '):\n' +
        (result.stdout || '') +
        '\n' +
        (result.stderr || '')
    );

  return result.stdout;
}

async function withTemporaryConsumer(prefix, check) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  let failed = false;
  let failure;
  let result;

  try {
    result = await check(temporary);
  } catch (error) {
    failed = true;
    failure = error;
  }

  try {
    fs.rmSync(temporary, { recursive: true, force: true });
  } catch (cleanupError) {
    if (failed) {
      // eslint-disable-next-line preserve-caught-error -- AggregateError.errors retains both original values.
      throw new AggregateError([failure, cleanupError], 'Consumer checks and cleanup failed at ' + temporary);
    }

    throw new Error('Consumer cleanup failed at ' + temporary, { cause: cleanupError });
  }

  if (failed) throw failure;

  return result;
}

async function withStagedConsumer(check) {
  if (!fs.existsSync(path.join(packageRoot, 'package.json')))
    throw Error('Run npm run build before checking the generated package.');

  return withTemporaryConsumer('go-types-consumer-', async (temporary) => {
    fs.writeFileSync(path.join(temporary, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
    fs.mkdirSync(path.join(temporary, 'node_modules'));
    fs.cpSync(packageRoot, path.join(temporary, 'node_modules', 'go-types'), { recursive: true });

    return await check(temporary);
  });
}

module.exports = { run, withTemporaryConsumer, withStagedConsumer };
