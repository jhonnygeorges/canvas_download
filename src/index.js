// src/index.js
'use strict';
const path = require('path');
const fs = require('fs-extra');
const config = require('../config.json');
const logger = require('./logger');
const { setup: authSetup } = require('./auth');
const { initClient } = require('./api');
const { init: initDownloader } = require('./downloader');
const { fetchAllCourses, selectCourses } = require('./courses');
const { downloadCourse } = require('./canvas');
const { createZip } = require('./zipper');

async function main() {
  console.log('\n' + '='.repeat(60));
  console.log('  Wharton Canvas Material Downloader');
  console.log('='.repeat(60) + '\n');

  // Wire logger config
  logger.logFile = config.failedLogFile || 'failed_downloads.log';

  // 1. Playwright login — opens browser, waits for manual PennKey login
  const { browser, context, page, cookieHeader } = await authSetup(config);

  try {
    // 2. Init API + downloader with session cookies extracted from Playwright
    initClient(cookieHeader, config);
    initDownloader(cookieHeader, config);

    // 3. Fetch all courses and let user select which to download
    const allCourses = await fetchAllCourses();
    const selectedCourses = await selectCourses(allCourses);

    if (!selectedCourses.length) {
      logger.warn('No courses selected. Exiting.');
      return;
    }

    // 4. Create output directory
    const outputDir = path.resolve(config.outputDir || 'wharton_materials');
    await fs.ensureDir(outputDir);
    logger.info(`Output directory: ${outputDir}`);

    // 5. Download each selected course
    for (const course of selectedCourses) {
      try {
        await downloadCourse(course, outputDir, page, context, config);
      } catch (err) {
        logger.error(`Unexpected error for course "${course.name}": ${err.message}`);
        logger.logFailed(`course:${course.id}`, err.message);
      }
    }

    // 6. Save failed URLs log
    await logger.saveFailedLog();

    // 7. Print download summary
    logger.printSummary();

    // 8. Zip the entire output folder
    const zipPath = path.resolve(config.zipOutput || 'wharton_materials.zip');
    await createZip(outputDir, zipPath);

    logger.success('Done!');
  } finally {
    // Always close the browser, even if an unhandled error escapes
    await browser.close().catch(() => {});
  }
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
