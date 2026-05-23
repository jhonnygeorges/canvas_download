// src/studynet.js
'use strict';
const path = require('path');
const fs = require('fs-extra');
const { sleep, sanitizePath, promptUser } = require('./utils');
const logger = require('./logger');

function isStudyNetUrl(url) {
  return /study\.net/i.test(url);
}

/**
 * Handle a study.net course pack link.
 * Uses the authenticated Playwright browser (Penn SSO cookies may carry over).
 * Detects login pages and pauses for manual login.
 * Finds downloadable items (PDFs, docs) and downloads them via Playwright.
 *
 * @param {object} page       - Playwright Page (Penn SSO already active)
 * @param {object} context    - Playwright BrowserContext
 * @param {string} url        - study.net URL
 * @param {string} outputDir  - Destination folder (e.g. course/modules/ModName/studynet/)
 * @param {string} label      - Human label for this pack
 * @param {object} config
 */
async function handleStudyNetLink(page, context, url, outputDir, label, config) {
  logger.info(`study.net: ${url}`);
  await fs.ensureDir(outputDir);

  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 60_000 });
    await sleep(2000);

    const currentUrl = page.url();

    // Detect login page
    const isLoginPage = await page.$('input[type="password"]').then(el => !!el).catch(() => false);
    if (isLoginPage || /login|signin|auth/i.test(currentUrl)) {
      console.log('\n' + '='.repeat(60));
      console.log('  study.net requires login. Please log in in the browser.');
      console.log('='.repeat(60));
      await promptUser('  Press ENTER once logged into study.net...');
      await sleep(2000);
    }

    // Find all downloadable items on the page
    const downloadLinks = await page.$$eval('a[href]', anchors =>
      anchors
        .map(a => ({ href: a.href, text: (a.textContent || '').trim() }))
        .filter(({ href }) =>
          /\.(pdf|doc|docx|ppt|pptx)(\?|$)/i.test(href) ||
          /download|pdf|reading|chapter|case/i.test(href)
        )
    );

    if (!downloadLinks.length) {
      logger.warn(`No downloadable items found on study.net page: ${url}`);
      const html = await page.content();
      const filename = sanitizePath(label || 'studynet_page') + '.html';
      await fs.writeFile(path.join(outputDir, filename), html, 'utf8');
      logger.warn(`Saved page HTML for manual inspection: ${filename}`);
      return;
    }

    logger.info(`Found ${downloadLinks.length} downloadable item(s) on study.net`);

    for (let i = 0; i < downloadLinks.length; i++) {
      const { href, text } = downloadLinks[i];
      const safeName = sanitizePath(text || `item_${i + 1}`);
      const ext = (href.match(/\.(pdf|doc|docx|ppt|pptx)/i) || ['', 'pdf'])[1];
      const destPath = path.join(outputDir, `${safeName}.${ext}`);

      if (await fs.pathExists(destPath)) {
        logger.info(`Skipping (exists): ${safeName}.${ext}`);
        logger.recordSkipped();
        continue;
      }

      try {
        // Trigger download via Playwright (handles auth cookies automatically)
        const [download] = await Promise.all([
          page.waitForEvent('download', { timeout: 30_000 }),
          page.goto(href, { waitUntil: 'domcontentloaded' }),
        ]);
        await download.saveAs(destPath);
        const stat = await fs.stat(destPath);
        logger.success(`Downloaded: ${safeName}.${ext} (${(stat.size / 1024).toFixed(1)} KB)`);
        logger.recordDownload(stat.size);
      } catch {
        // Fallback: navigate and check final URL
        try {
          await page.goto(href, { waitUntil: 'networkidle', timeout: 30_000 });
          const pageUrl = page.url();
          if (pageUrl.endsWith('.pdf')) {
            const html = await page.content();
            await fs.writeFile(destPath, html, 'utf8');
            logger.warn(`Saved as content (may be HTML): ${safeName}`);
          } else {
            logger.logFailed(href, 'study.net item could not be downloaded');
          }
        } catch (innerErr) {
          logger.logFailed(href, `study.net error: ${innerErr.message}`);
        }
      }

      await sleep(config.delay || 1500);
    }
  } catch (err) {
    logger.logFailed(url, `study.net handler error: ${err.message}`);
  }
}

module.exports = { isStudyNetUrl, handleStudyNetLink };
