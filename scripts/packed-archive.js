'use strict';

const fs = require('node:fs');
const { gunzipSync } = require('node:zlib');

function invalid(reason) {
  throw new Error('Packed archive is not a valid npm tarball: ' + reason);
}

// Inspect the regular-file USTAR format emitted by npm for this package.
function inspectPackedArchive(archive, filename) {
  let tar;

  try {
    tar = gunzipSync(archive);
  } catch (error) {
    throw new Error('Packed archive is not valid gzip: ' + filename, { cause: error });
  }

  function octal(header, offset, length) {
    const text = header
      .subarray(offset, offset + length)
      .toString('ascii')
      .replace(/\0.*$/, '')
      .trim();

    if (!/^[0-7]+$/.test(text)) invalid('invalid numeric header');
    const value = Number.parseInt(text, 8);

    if (!Number.isSafeInteger(value)) invalid('oversized entry');

    return value;
  }

  if (tar.length < 1024 || tar.length % 512 !== 0) invalid('incomplete blocks');
  const files = new Map();
  const paths = new Set();
  let manifest;
  let ended = false;
  let unpackedSize = 0;

  for (let offset = 0; offset < tar.length;) {
    const header = tar.subarray(offset, offset + 512);

    if (header.every((byte) => byte === 0)) {
      if (tar.length - offset < 1024 || !tar.subarray(offset).every((byte) => byte === 0)) {
        invalid('invalid end blocks');
      }

      ended = true;
      break;
    }

    let checksum = 0;

    for (let index = 0; index < 512; index++) checksum += index >= 148 && index < 156 ? 32 : header[index];
    if (checksum !== octal(header, 148, 8)) invalid('header checksum mismatch');
    if (header.subarray(257, 265).toString('ascii') !== 'ustar\0' + '00') invalid('unsupported tar format');
    const size = octal(header, 124, 12);
    const data = offset + 512;
    const next = data + Math.ceil(size / 512) * 512;

    if (next > tar.length) invalid('truncated entry');
    if (!tar.subarray(data + size, next).every((byte) => byte === 0)) invalid('non-zero entry padding');
    const text = (start, length) =>
      header
        .subarray(start, start + length)
        .toString('utf8')
        .replace(/\0.*$/, '');
    const prefix = text(345, 155);
    const name = (prefix ? prefix + '/' : '') + text(0, 100);
    const directory = header[156] === 53;
    const canonical = directory ? name.replace(/\/$/, '') : name;

    if ((!directory && header[156] !== 0 && header[156] !== 48) || (directory && size !== 0)) {
      invalid('unsupported entry: ' + name);
    }

    if (
      (!canonical.startsWith('package/') && canonical !== 'package') ||
      canonical.includes('\\') ||
      canonical.split('/').some((part) => !part || part === '.' || part === '..')
    )
      invalid('invalid path: ' + name);
    if (paths.has(canonical)) invalid('duplicate path: ' + name);
    paths.add(canonical);
    if (!directory) {
      const relative = canonical.slice('package/'.length);

      if (!relative) invalid('empty file path');
      files.set(relative, size);
      unpackedSize += size;
      if (relative === 'package.json') {
        try {
          manifest = JSON.parse(tar.subarray(data, data + size).toString('utf8'));
        } catch (error) {
          throw new Error('Packed archive has invalid package.json', { cause: error });
        }
      }
    }

    offset = next;
  }

  if (!ended) invalid('missing end blocks');
  if (!manifest || typeof manifest.name !== 'string' || typeof manifest.version !== 'string') {
    invalid('package identity mismatch');
  }

  return { manifest, files, unpackedSize };
}

function validatePackedArchive(filename, report, metadata) {
  if (!fs.lstatSync(filename).isFile()) invalid('expected a regular file');
  const archive = fs.readFileSync(filename);
  const { manifest, files, unpackedSize } = inspectPackedArchive(archive, filename);

  if (manifest.name !== metadata.name || manifest.version !== metadata.version) {
    invalid('package identity mismatch');
  }

  if (
    report.name !== metadata.name ||
    report.version !== metadata.version ||
    report.size !== archive.length ||
    report.unpackedSize !== unpackedSize ||
    report.entryCount !== files.size ||
    !Array.isArray(report.files) ||
    report.files.length !== files.size
  )
    invalid('metadata differs from npm report');
  const reported = new Set();

  for (const entry of report.files) {
    if (!entry || !files.has(entry.path) || reported.has(entry.path) || files.get(entry.path) !== entry.size) {
      invalid('inventory differs from npm report');
    }

    reported.add(entry.path);
  }
}

module.exports = { inspectPackedArchive, validatePackedArchive };
