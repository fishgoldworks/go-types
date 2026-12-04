'use strict';

const { Transform } = require('node:stream');

// A successful file process can be synthetic (for example, process.exit(0)).
// Require the native runner's completion events, independently of its reporters.
let completed = false;

process.once('exit', (code) => {
  if (code === 0 && !completed) {
    process.stderr.write('Runtime test run did not complete.\n');
    process.exitCode = 1;
  }
});

const pending = new Set();
let isolatedFiles = 0;
let cases = 0;
let summary;

const reporter = new Transform({
  writableObjectMode: true,
  transform({ type, data }, encoding, callback) {
    // File-wrapper events precede the actual tests, including files that exit
    // before registering a callback. Sharding only enqueues selected files.
    if (
      type === 'test:enqueue' &&
      data.nesting === 0 &&
      data.line === 1 &&
      data.column === 1 &&
      data.name === data.file
    )
      pending.add(data.file);
    if (type === 'test:summary') {
      if (data.file) {
        pending.delete(data.file);
        isolatedFiles++;
        cases += data.counts.tests;
      } else {
        summary = data;
      }
    }

    callback();
  },
  final(callback) {
    if (!summary) {
      callback(Error('Runtime test run did not complete.'));
    } else if (pending.size) {
      callback(Error('Runtime test file did not complete: ' + [...pending].join(', ')));
    } else if ((isolatedFiles ? cases : summary.counts.tests) === 0) {
      callback(Error('No runtime test cases selected.'));
    } else {
      // Without process isolation there is only the final summary. The exit
      // guard still rejects an early zero exit in that shared process.
      completed = true;
      callback();
    }
  }
});

reporter.once('pipe', (source) => {
  const limit = source.getMaxListeners();

  // One extra reporter pipeline adds four end listeners to the native stream.
  // Allow those on this stream only; preserve an existing unlimited setting.
  if (limit !== 0) source.setMaxListeners(limit + 4);
});

module.exports = reporter;
