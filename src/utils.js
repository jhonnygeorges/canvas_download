// src/utils.js
'use strict';
const readline = require('readline');
const sanitize = require('sanitize-filename');
const path = require('path');

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Sanitize each segment of a path separately so slashes are preserved.
 * Truncates each segment to 200 chars to respect OS filename limits.
 */
function sanitizePath(...segments) {
  return path.join(
    ...segments.map(s => {
      const safe = sanitize(String(s), { replacement: '_' });
      return safe.length > 200 ? safe.slice(0, 200) : safe;
    })
  );
}

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 ** 2).toFixed(2) + ' MB';
}

function promptUser(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => {
    rl.question(question, answer => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

module.exports = { sleep, sanitizePath, formatBytes, promptUser };
