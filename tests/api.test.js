'use strict';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { initDb, setDb, queryJobs, getDateWiseFeed, getDashboardSummary, getStatesDirectory, getJobById } = require('../src/db');
const { evaluateEligibility } = require('../src/eligibility');
const { extractProfileFromMessage, handleAssistantQuery } = require('../src/assistant');
const { parseRssItems, parseHtmlNotices } = require('../src/collector');
const { createServer } = require('../server');

let db;
let server;
let baseUrl;

before(async () => {
  db = initDb(':memory:');
  setDb(db);
  server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('Nationwide Coverage & Database Integrity', () => {
  test('monitors 55+ official boards covering all 28 states, Central Govt & PSUs', () => {
    const summary = getDashboardSummary(db);
    assert.ok(summary.metrics.sources_total >= 55, `expected >= 55 sources, got ${summary.metrics.sources_total}`);
    assert.ok(summary.metrics.states_covered >= 28, `expected >= 28 states/UTs, got ${summary.metrics.states_covered}`);
    assert.ok(summary.metrics.today_count >= 5, 'expected >= 5 jobs today');

    const states = getStatesDirectory(db);
    const names = new Set(states.map((s) => s.state));
    for (const st of ['All India', 'Andhra Pradesh', 'Telangana', 'Karnataka', 'Kerala', 'Tamil Nadu', 'Maharashtra', 'Gujarat', 'Uttar Pradesh', 'Bihar', 'West Bengal', 'Odisha', 'Assam', 'Punjab', 'Rajasthan']) {
      assert.ok(names.has(st), `missing state: ${st}`);
    }
  });

  test('organizes jobs chronologically and supports PSU & state filtering', () => {
    const feed = getDateWiseFeed(db, { days: 30 });
    assert.equal(feed.groups[0].label, 'Today');
    const psus = queryJobs(db, { category: 'PSUs & Engineering' });
    assert.ok(psus.items.some((j) => j.org_short === 'ONGC'));
    assert.ok(psus.items.some((j) => j.org_short === 'NTPC'));
    assert.ok(psus.items.some((j) => j.org_short === 'ISRO'));
    assert.ok(psus.items.some((j) => j.org_short === 'HAL'));
  });
});

describe('Eligibility & AI Assistant', () => {
  test('applies OBC +3, SC/ST +5, and strict defence rules', () => {
    const ssc = getJobById(db, 'ssc-cgl-ref');
    assert.equal(evaluateEligibility(ssc, { qualification: 'Any Graduate', age: 30, category: 'General' }).status, 'eligible');
    assert.equal(evaluateEligibility(ssc, { qualification: 'Any Graduate', age: 32, category: 'OBC' }).status, 'check');
    assert.equal(evaluateEligibility(ssc, { qualification: 'Any Graduate', age: 34, category: 'SC' }).status, 'check');
    assert.equal(evaluateEligibility(getJobById(db, 'upsc-cds-ref'), { qualification: 'Any Graduate', age: 27, category: 'SC' }).status, 'ineligible');
  });

  test('AI extracts profile & answers in clean English with zero Telugu/Hindi script', async () => {
    const p = extractProfileFromMessage('I am 26, B.Tech, OBC from Andhra Pradesh');
    assert.equal(p.age, 26);
    assert.equal(p.qualification, 'B.Tech / B.E.');
    assert.equal(p.category, 'OBC');
    assert.equal(p.state, 'Andhra Pradesh');

    const res = await handleAssistantQuery(db, { message: 'Show PSU engineering jobs like ONGC NTPC ISRO' });
    assert.ok(res.jobs.length > 0);
    assert.ok(!/[\u0C00-\u0C7F\u0900-\u097F]/.test(res.reply), 'reply must be universal English (no Telugu/Devanagari script)');
  });
});

describe('Collector Parsers & HTTP API', () => {
  test('parses RSS and HTML notices', () => {
    const rss = '<rss><channel><item><title>Recruitment Notification for 100 Engineers</title><link>https://example.gov.in/n.pdf</link></item></channel></rss>';
    assert.equal(parseRssItems(rss, { portal_url: 'https://example.gov.in' }).length, 1);
    const html = '<a href="/careers/clerk.pdf">Recruitment Notification for Junior Clerk Posts</a>';
    assert.equal(parseHtmlNotices(html, { portal_url: 'https://example.gov.in', feed_url: 'https://example.gov.in' }).length, 1);
  });

  test('serves API endpoints, clean English index.html, and blocks traversal', async () => {
    const health = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
    assert.equal(health.app, 'governmentjobupdates');

    const states = await fetch(`${baseUrl}/api/states`).then((r) => r.json());
    assert.ok(states.states.length >= 29);

    const html = await fetch(`${baseUrl}/`).then((r) => r.text());
    assert.match(html, /governmentjobupdates/);
    assert.ok(!/[\u0C00-\u0C7F\u0900-\u097F]/.test(html), 'index.html must contain only universal English');
    assert.ok(!/Noto Sans Telugu/i.test(html), 'index.html must not load Telugu fonts');

    const bad = await fetch(`${baseUrl}/..%2fpackage.json`);
    assert.ok(bad.status === 403 || bad.status === 404);
  });
});
