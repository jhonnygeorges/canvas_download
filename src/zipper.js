// src/zipper.js
'use strict';
const archiver = require('archiver');
const fs = require('fs-extra');
const path = require('path');
const logger = require('./logger');

/**
 * Compress sourceDir into zipPath using archiver.
 * Removes any existing zip at zipPath before creating new one.
 * @param {string} sourceDir - folder to compress
 * @param {string} zipPath   - output zip file path
 */
async function createZip(sourceDir, zipPath) {
  logger.info(`Zipping ${sourceDir} → ${zipPath} ...`);
  await fs.remove(zipPath).catch(() => {});

  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(zipPath);
    const archive = archiver('zip', { zlib: { level: 6 } });

    output.on('close', () => {
      const mb = (archive.pointer() / 1024 / 1024).toFixed(2);
      logger.success(`Zip created: ${zipPath} (${mb} MB)`);
      resolve();
    });

    archive.on('error', reject);
    archive.pipe(output);
    archive.directory(sourceDir, path.basename(sourceDir));
    archive.finalize();
  });
}

module.exports = { createZip };
