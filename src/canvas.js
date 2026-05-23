// src/canvas.js
'use strict';
const path = require('path');
const fs = require('fs-extra');
const pLimit = require('p-limit');
const { paginate, get } = require('./api');
const { downloadFile, saveText } = require('./downloader');
const { isPennLibraryUrl, handlePennLibraryLink } = require('./pennlibrary');
const { isStudyNetUrl, handleStudyNetLink } = require('./studynet');
const { sleep, sanitizePath } = require('./utils');
const logger = require('./logger');

/**
 * Download everything for a single course.
 *
 * @param {object} course   - { id, name, courseCode, term }
 * @param {string} baseDir  - e.g. "wharton_materials"
 * @param {object} page     - Playwright Page
 * @param {object} context  - Playwright BrowserContext
 * @param {object} config
 */
async function downloadCourse(course, baseDir, page, context, config) {
  const courseDir = path.join(baseDir, sanitizePath(course.name));
  logger.info(`\n${'─'.repeat(60)}`);
  logger.info(`Course: ${course.name}`);
  logger.info(`${'─'.repeat(60)}`);

  await Promise.all([
    downloadFiles(course, path.join(courseDir, 'files'), config),
    downloadSyllabus(course, path.join(courseDir, 'syllabus')),
  ]);

  await downloadModules(course, courseDir, page, context, config);
  await downloadAssignments(course, path.join(courseDir, 'assignments'), config);
}

// ─── FILES TAB ────────────────────────────────────────────────────────────────

async function downloadFiles(course, outputDir, config) {
  logger.info(`  [Files] Fetching file list for course ${course.id}...`);
  let files;
  try {
    files = await paginate(`/courses/${course.id}/files`);
  } catch (err) {
    const status = err.response ? err.response.status : 'unknown';
    logger.warn(`  [Files] Could not fetch files (HTTP ${status}): ${err.message}`);
    return;
  }

  if (!files.length) {
    logger.info('  [Files] No files found.');
    return;
  }

  logger.info(`  [Files] ${files.length} file(s) to download`);

  // Build folder path map: folder_id → relative path
  const folderMap = {};
  try {
    const folders = await paginate(`/courses/${course.id}/folders`);
    for (const f of folders) {
      // full_name looks like "course files/Week 1/Readings"
      const stripped = f.full_name.replace(/^course files\/?/i, '');
      // Sanitize each segment individually so OS-illegal chars are stripped
      folderMap[f.id] = stripped
        .split('/')
        .filter(Boolean)
        .map(seg => sanitizePath(seg))
        .join(path.sep);
    }
  } catch {
    logger.warn('  [Files] Could not fetch folder structure; using flat layout.');
  }

  const limit = pLimit(config.concurrentDownloads || 2);
  const tasks = files.map(file =>
    limit(async () => {
      const folderRel = folderMap[file.folder_id] || '';
      const destDir = folderRel ? path.join(outputDir, folderRel) : outputDir;
      const destPath = path.join(destDir, sanitizePath(file.display_name || file.filename));

      if (!file.url) {
        logger.warn(`  [Files] No URL for: ${file.display_name}`);
        return;
      }
      await downloadFile(file.url, destPath);
      await sleep(config.delay || 1500);
    })
  );

  await Promise.all(tasks);
}

// ─── SYLLABUS ─────────────────────────────────────────────────────────────────

async function downloadSyllabus(course, outputDir) {
  logger.info('  [Syllabus] Fetching...');
  try {
    const data = await get(`/courses/${course.id}`, { 'include[]': 'syllabus_body' });
    if (!data.syllabus_body) {
      logger.info('  [Syllabus] No syllabus found.');
      return;
    }
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Syllabus — ${course.name}</title></head><body>${data.syllabus_body}</body></html>`;
    await saveText(html, path.join(outputDir, 'syllabus.html'));
  } catch (err) {
    const status = err.response ? err.response.status : 'unknown';
    logger.warn(`  [Syllabus] Error (HTTP ${status}): ${err.message}`);
  }
}

// ─── MODULES TAB ──────────────────────────────────────────────────────────────

async function downloadModules(course, courseDir, page, context, config) {
  logger.info('  [Modules] Fetching module list...');
  let modules;
  try {
    modules = await paginate(`/courses/${course.id}/modules`);
  } catch (err) {
    const status = err.response ? err.response.status : 'unknown';
    logger.warn(`  [Modules] Could not fetch modules (HTTP ${status}): ${err.message}`);
    return;
  }

  logger.info(`  [Modules] ${modules.length} module(s) found`);

  for (const mod of modules) {
    const modDir = path.join(courseDir, 'modules', sanitizePath(mod.name || `Module_${mod.id}`));
    logger.info(`    Module: ${mod.name}`);

    let items;
    try {
      items = await paginate(`/courses/${course.id}/modules/${mod.id}/items`);
    } catch (err) {
      logger.warn(`    Could not fetch items for module "${mod.name}": ${err.message}`);
      continue;
    }

    for (const item of items) {
      await handleModuleItem(item, mod, course, modDir, page, context, config);
      await sleep(config.delay || 1500);
    }
  }
}

async function handleModuleItem(item, mod, course, modDir, page, context, config) {
  const label = item.title || item.type || 'item';

  switch (item.type) {
    case 'File': {
      if (!item.content_id) break;
      let fileData;
      try {
        fileData = await get(`/files/${item.content_id}`);
      } catch {
        logger.warn(`    [Module item] Could not get file info for: ${label}`);
        break;
      }
      if (fileData && fileData.url) {
        const destPath = path.join(modDir, sanitizePath(fileData.display_name || label));
        await downloadFile(fileData.url, destPath);
      }
      break;
    }

    case 'Page': {
      if (!item.page_url) break;
      try {
        const pageData = await get(`/courses/${course.id}/pages/${item.page_url}`);
        if (pageData && pageData.body) {
          const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${label}</title></head><body>${pageData.body}</body></html>`;
          const destPath = path.join(modDir, sanitizePath(label) + '.html');
          await saveText(html, destPath);
        }
      } catch (err) {
        logger.warn(`    [Module item] Page error for "${label}": ${err.message}`);
      }
      break;
    }

    case 'ExternalUrl': {
      const extUrl = item.external_url;
      if (!extUrl) break;

      if (isPennLibraryUrl(extUrl)) {
        const pennDir = path.join(modDir, 'penn_library');
        await handlePennLibraryLink(page, extUrl, pennDir, label, config);
      } else if (isStudyNetUrl(extUrl)) {
        const studyDir = path.join(modDir, 'studynet');
        await handleStudyNetLink(page, context, extUrl, studyDir, label, config);
      } else {
        // Save URL as a plain-text bookmark for later reference
        const destPath = path.join(modDir, 'external_urls.txt');
        await fs.ensureDir(modDir);
        await fs.appendFile(destPath, `${label}: ${extUrl}\n`, 'utf8');
        logger.info(`    [Module item] External URL saved: ${label}`);
      }
      break;
    }

    case 'ExternalTool': {
      // LTI tools — log URL if available
      const extUrl = item.external_url || item.url;
      if (extUrl) {
        const destPath = path.join(modDir, 'external_tools.txt');
        await fs.ensureDir(modDir);
        await fs.appendFile(destPath, `${label}: ${extUrl}\n`, 'utf8');
      }
      break;
    }

    case 'SubHeader':
      // Section dividers — nothing to download
      break;

    default:
      logger.info(`    [Module item] Unhandled type "${item.type}": ${label}`);
  }
}

// ─── ASSIGNMENTS TAB ──────────────────────────────────────────────────────────

async function downloadAssignments(course, outputDir, config) {
  logger.info('  [Assignments] Fetching...');
  let assignments;
  try {
    assignments = await paginate(`/courses/${course.id}/assignments`);
  } catch (err) {
    const status = err.response ? err.response.status : 'unknown';
    logger.warn(`  [Assignments] Could not fetch (HTTP ${status}): ${err.message}`);
    return;
  }

  logger.info(`  [Assignments] ${assignments.length} assignment(s)`);

  for (const assignment of assignments) {
    const aDir = path.join(outputDir, sanitizePath(assignment.name || `assignment_${assignment.id}`));

    // Save description as HTML
    if (assignment.description) {
      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${assignment.name}</title></head><body>${assignment.description}</body></html>`;
      await saveText(html, path.join(aDir, 'description.html'));
    }

    // Download any file attachments embedded in the description
    const fileMatches = (assignment.description || '').matchAll(
      /https:\/\/[^"']+\/files\/(\d+)\/download[^"']*/g
    );
    for (const [fileUrl, fileId] of fileMatches) {
      // Fetch metadata to get the real display name + extension
      let filename = `attachment_${fileId}`;
      try {
        const fileData = await get(`/files/${fileId}`);
        if (fileData && fileData.display_name) filename = sanitizePath(fileData.display_name);
      } catch {
        // Fall back to generic name if API call fails
      }
      await downloadFile(fileUrl, path.join(aDir, filename));
      await sleep(config.delay || 1500);
    }
  }
}

module.exports = { downloadCourse };
