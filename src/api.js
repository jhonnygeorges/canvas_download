// src/api.js
'use strict';
const axios = require('axios');
const { sleep } = require('./utils');
const logger = require('./logger');

let _client = null;
let _delay = 1500;

function initClient(cookieHeader, config) {
  _delay = config.delay || 1500;
  _client = axios.create({
    baseURL: config.canvasBaseUrl + '/api/v1',
    headers: {
      Cookie: cookieHeader,
      'User-Agent': 'Mozilla/5.0 (compatible; WhartonDownloader/1.0)',
      Accept: 'application/json',
    },
    maxRedirects: 10,
    timeout: 30_000,
  });
  return _client;
}

function getClient() {
  if (!_client) throw new Error('API client not initialized. Call initClient() first.');
  return _client;
}

/**
 * Fetch all pages of a Canvas API endpoint.
 * @param {string} endpoint  - e.g. '/courses' or '/courses/123/files'
 * @param {object} params    - query string params for the first request
 * @returns {Promise<any[]>}
 */
async function paginate(endpoint, params = {}) {
  const client = getClient();
  const results = [];
  let url = endpoint;
  let isFirst = true;

  while (url) {
    let response;
    try {
      response = await client.get(url, isFirst ? { params: { per_page: 100, ...params } } : {});
    } catch (err) {
      logger.warn(`Paginate error on ${url}: ${err.message}`);
      throw err; // re-throw so callers' try/catch blocks fire and log HTTP status
    }

    const data = response.data;
    if (Array.isArray(data)) results.push(...data);
    else if (data) results.push(data);

    // Follow Link: <url>; rel="next"
    const link = response.headers['link'] || '';
    const nextMatch = link.match(/<([^>]+)>;\s*rel="next"/);
    url = nextMatch ? nextMatch[1] : null;
    isFirst = false;

    if (url) await sleep(_delay);
  }

  return results;
}

/**
 * Single GET, returns response.data. Use for non-list endpoints.
 */
async function get(endpoint, params = {}) {
  const client = getClient();
  const response = await client.get(endpoint, { params });
  return response.data;
}

module.exports = { initClient, getClient, paginate, get };
