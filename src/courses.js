// src/courses.js
'use strict';
const { paginate } = require('./api');
const { promptUser } = require('./utils');
const logger = require('./logger');

/**
 * Fetch all courses the user has access to (active + past enrollments).
 * Returns array of { id, name, courseCode, term, workflowState }.
 */
async function fetchAllCourses() {
  logger.info('Fetching course list...');

  const [activeCourses, allCourses] = await Promise.all([
    paginate('/courses', { enrollment_state: 'active', include: ['term'] }),
    paginate('/courses', { include: ['term'] }),
  ]);

  // Deduplicate by id
  const seen = new Set();
  const courses = [];
  for (const c of [...activeCourses, ...allCourses]) {
    if (!seen.has(c.id)) {
      seen.add(c.id);
      courses.push({
        id: c.id,
        name: c.name || c.course_code || `Course ${c.id}`,
        courseCode: c.course_code || '',
        term: c.term ? c.term.name : 'Unknown Term',
        workflowState: c.workflow_state,
      });
    }
  }

  return courses;
}

/**
 * Print course list and prompt user to select which to download.
 * Supports: "all", comma-separated numbers, ranges like "1-3,5"
 * Returns array of selected course objects.
 */
async function selectCourses(courses) {
  if (!courses.length) {
    logger.warn('No courses found.');
    return [];
  }

  console.log('\n' + '='.repeat(70));
  console.log('  COURSES FOUND:');
  console.log('='.repeat(70));
  courses.forEach((c, i) => {
    const idx = String(i + 1).padStart(3);
    console.log(`  ${idx}. [${c.term}] ${c.name} (${c.courseCode})`);
  });
  console.log('='.repeat(70));
  console.log('  Enter comma-separated numbers, ranges (e.g. 1-3,5), or "all"');

  const answer = await promptUser('  Your selection: ');

  if (answer.toLowerCase() === 'all') return courses;

  // Parse "1,2,4-6" style input
  const indices = new Set();
  for (const part of answer.split(',')) {
    const trimmed = part.trim();
    const range = trimmed.match(/^(\d+)-(\d+)$/);
    if (range) {
      const start = parseInt(range[1], 10);
      const end = parseInt(range[2], 10);
      for (let i = start; i <= end; i++) indices.add(i);
    } else {
      const n = parseInt(trimmed, 10);
      if (!isNaN(n)) indices.add(n);
    }
  }

  const selected = [...indices]
    .filter(i => i >= 1 && i <= courses.length)
    .map(i => courses[i - 1]);

  if (!selected.length) {
    logger.warn('No valid courses selected. Exiting.');
    process.exit(0);
  }

  logger.info(`Selected ${selected.length} course(s).`);
  return selected;
}

module.exports = { fetchAllCourses, selectCourses };
