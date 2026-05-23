// src/pennlibrary.js
'use strict';
const path = require('path');
const fs = require('fs-extra');
const { sleep, sanitizePath } = require('./utils');
const { downloadFile, saveText } = require('./downloader');
const logger = require('./logger');

const PENN_PROXY_PATTERNS = [
  /proxy\.library\.upenn\.edu/,
  /library\.upenn\.edu/,
];

function isPennLibraryUrl(url) {
  return PENN_PROXY_PATTERNS.some(p => p.test(url));
}

/**
 * Handle a Penn Library / proxy URL.
 * Navigates in Playwright (already authenticated via Penn SSO), resolves the
 * resource, and downloads the PDF. Falls back to HTML save if no PDF found.
 *
 * @param {object} page        - Playwright Page object (already logged in)
 * @param {string} url         - The proxy/library URL
 * @param {string} outputDir   - Destination folder (e.g. course/modules/ModName/penn_library/)
 * @param {string} label       - Human-readable label for the file
 * @param {object} config
 */
async function handlePennLibraryLink(page, url, outputDir, label, config) {
  logger.info(`Penn Library: ${url}`);
  await fs.ensureDir(outputDir);

  try {
    // Navigate and wait for final page load
    const response = await page.goto(url, { waitUntil: 'networkidle', timeout: 60_000 });
    await sleep(2000);

    const finalUrl = page.url();
    logger.info(`  Resolved to: ${finalUrl}`);

    // Case 1: The page itself IS a PDF (Content-Type: application/pdf)
    const contentType = response ? (response.headers()['content-type'] || '') : '';
    if (contentType.includes('pdf') || finalUrl.endsWith('.pdf')) {
      const filename = sanitizePath(label || path.basename(new URL(finalUrl).pathname)) + '.pdf';
      const destPath = path.join(outputDir, filename);
      await downloadFile(finalUrl, destPath);
      return;
    }

    // Case 2: Look for a PDF link on the resolved page
    const pdfLinks = await page.$$eval('a[href]', anchors =>
      anchors
        .map(a => a.href)
        .filter(href => /\.pdf(\?|$)/i.test(href) || /pdf/i.test(href))
    );

    if (pdfLinks.length > 0) {
      for (const pdfUrl of pdfLinks.slice(0, 3)) {
        const filename = sanitizePath(label || 'document') + '.pdf';
        const destPath = path.join(outputDir, filename);
        const ok = await downloadFile(pdfUrl, destPath);
        if (ok) return;
      }
    }

    // Case 3: Try to trigger a download by clicking a download button
    const downloadBtn = await page.$('a[href*="download"], button:has-text("Download"), a:has-text("PDF")');
    if (downloadBtn) {
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 15_000 }).catch(() => null),
        downloadBtn.click(),
      ]);
      if (download) {
        const filename = sanitizePath(label || await download.suggestedFilename());
        const destPath = path.join(outputDir, filename);
        await download.saveAs(destPath);
        const dlStat = await fs.stat(destPath);
        logger.success(`Downloaded via button: ${filename}`);
        logger.recordDownload(dlStat.size);
        return;
      }
    }

    // Case 4: HTML fallback — use saveText for consistent skip-check and byte counting
    const html = await page.content();
    const filename = sanitizePath(label || 'page') + '.html';
    const destPath = path.join(outputDir, filename);
    await saveText(html, destPath);
    logger.warn(`Saved as HTML fallback: ${filename}`);
  } catch (err) {
    logger.logFailed(url, `Penn Library error: ${err.message}`);
  }

  await sleep(config.delay || 1500);
}

module.exports = { isPennLibraryUrl, handlePennLibraryLink };
