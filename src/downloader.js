// src/downloader.js
'use strict';
const axios = require('axios');
const fs = require('fs-extra');
const path = require('path');
const { sleep } = require('./utils');
const logger = require('./logger');

let _cookieHeader = '';
let _config = {};

function init(cookieHeader, config) {
  _cookieHeader = cookieHeader;
  _config = config;
}

/**
 * Download a file to destPath via axios stream.
 * Skips if file already exists with non-zero size (resume support).
 * Retries up to config.maxRetries on failure.
 * @returns {Promise<boolean>} true if downloaded, false if skipped or failed
 */
async function downloadFile(url, destPath, opts = {}) {
  // Skip if file already exists and has non-zero size
  if (await fs.pathExists(destPath)) {
    const stat = await fs.stat(destPath);
    if (stat.size > 0) {
      logger.info(`Skipping (exists): ${path.basename(destPath)}`);
      logger.recordSkipped();
      return false;
    }
  }

  await fs.ensureDir(path.dirname(destPath));

  const cookies = opts.cookieOverride || _cookieHeader;
  const maxRetries = _config.maxRetries || 3;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const response = await axios({
        method: 'GET',
        url,
        responseType: 'stream',
        headers: {
          Cookie: cookies,
          'User-Agent': 'Mozilla/5.0 (compatible; WhartonDownloader/1.0)',
        },
        maxRedirects: 10,
        timeout: 120_000,
      });

      const writer = fs.createWriteStream(destPath);

      await new Promise((resolve, reject) => {
        response.data.pipe(writer);
        writer.on('finish', resolve);
        writer.on('error', reject);
        response.data.on('error', reject);
      });

      const stat = await fs.stat(destPath);
      logger.success(`Downloaded: ${path.basename(destPath)} (${(stat.size / 1024).toFixed(1)} KB)`);
      logger.recordDownload(stat.size);
      return true;
    } catch (err) {
      // If 401, verifier token expired — log and bail immediately (no retry)
      if (err.response && err.response.status === 401) {
        logger.warn(`401 Unauthorized for ${path.basename(destPath)} — verifier expired?`);
        logger.logFailed(url, '401 Unauthorized (verifier token expired)');
        await fs.remove(destPath).catch(() => {});
        return false;
      }

      if (attempt < maxRetries) {
        logger.warn(`Retry ${attempt}/${maxRetries} for ${path.basename(destPath)}: ${err.message}`);
        await sleep(_config.delay || 1500);
      } else {
        logger.logFailed(url, err.message);
        await fs.remove(destPath).catch(() => {});
        return false;
      }
    }
  }
  return false;
}

/**
 * Save text/HTML content directly to disk (no HTTP request).
 * Skips if file already exists.
 */
async function saveText(content, destPath) {
  if (await fs.pathExists(destPath)) {
    const stat = await fs.stat(destPath);
    if (stat.size > 0) {
      logger.info(`Skipping (exists): ${path.basename(destPath)}`);
      logger.recordSkipped();
      return;
    }
  }
  await fs.ensureDir(path.dirname(destPath));
  await fs.writeFile(destPath, content, 'utf8');
  logger.success(`Saved text: ${path.basename(destPath)}`);
  logger.recordDownload(Buffer.byteLength(content, 'utf8'));
}

module.exports = { init, downloadFile, saveText };
