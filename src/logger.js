// src/logger.js
'use strict';
const fs = require('fs-extra');
const chalk = require('chalk');

class Logger {
  constructor() {
    this.failedUrls = [];
    this.downloadedFiles = 0;
    this.totalBytes = 0;
    this.skippedFiles = 0;
    this.logFile = null; // set by index.js after config loads
  }

  info(msg)    { console.log(chalk.cyan('[INFO]'), msg); }
  success(msg) { console.log(chalk.green('[OK]  '), msg); }
  warn(msg)    { console.log(chalk.yellow('[WARN]'), msg); }
  error(msg)   { console.log(chalk.red('[ERR] '), msg); }

  logFailed(url, reason) {
    this.failedUrls.push({ url, reason, timestamp: new Date().toISOString() });
    this.error(`Failed: ${url} — ${reason}`);
  }

  recordDownload(bytes) {
    this.downloadedFiles++;
    this.totalBytes += bytes || 0;
  }

  recordSkipped() { this.skippedFiles++; }

  async saveFailedLog() {
    if (!this.logFile || !this.failedUrls.length) return;
    const lines = this.failedUrls.map(
      ({ timestamp, reason, url }) => `[${timestamp}] ${reason}: ${url}`
    );
    await fs.writeFile(this.logFile, lines.join('\n') + '\n', 'utf8');
    this.warn(`${this.failedUrls.length} failures written to ${this.logFile}`);
  }

  printSummary() {
    const mb = (this.totalBytes / 1024 / 1024).toFixed(2);
    console.log('\n' + chalk.bold('════════════ Summary ════════════'));
    console.log(chalk.green(`  Downloaded : ${this.downloadedFiles} files (${mb} MB)`));
    console.log(chalk.yellow(`  Skipped    : ${this.skippedFiles} files (already exist)`));
    console.log(chalk.red(`  Failed     : ${this.failedUrls.length} URLs`));
    console.log(chalk.bold('═════════════════════════════════'));
  }
}

module.exports = new Logger();
