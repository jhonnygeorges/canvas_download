// src/auth.js
'use strict';
const { chromium } = require('playwright');
const { promptUser } = require('./utils');
const logger = require('./logger');

async function setup(config) {
  logger.info('Launching Chromium (headful)...');
  const browser = await chromium.launch({
    headless: config.headless === true,
    args: ['--disable-blink-features=AutomationControlled'],
  });

  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
      '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  });

  const page = await context.newPage();
  logger.info('Navigating to Canvas login...');
  await page.goto(config.canvasBaseUrl + '/login/saml', { waitUntil: 'domcontentloaded' });

  console.log('\n' + '='.repeat(60));
  console.log('  ACTION REQUIRED: Log in with your PennKey in the browser.');
  console.log('  Complete DUO/2FA if prompted.');
  console.log('='.repeat(60) + '\n');

  await promptUser('  Press ENTER here once you see your Canvas Dashboard...');

  // Verify we landed on the dashboard (not still on a login page)
  const currentUrl = page.url();
  if (/login|sso\.upenn|idp\.upenn/i.test(currentUrl)) {
    logger.warn(`Current URL looks like a login page: ${currentUrl}`);
    logger.warn('Continuing anyway — if downloads fail, re-run and log in fully.');
  } else {
    logger.success(`Logged in. Current URL: ${currentUrl}`);
  }

  // Extract all cookies for this domain
  const cookies = await context.cookies();
  const cookieHeader = cookies.map(c => `${c.name}=${c.value}`).join('; ');

  return { browser, context, page, cookies, cookieHeader };
}

module.exports = { setup };
