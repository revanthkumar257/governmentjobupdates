'use strict';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { initDb, setDb, queryJobs, getDashboardSummary, getStatesDirectory, insertCurrentAffair, queryCurrentAffairs } = require('../src/db');
const { isValidActiveNotice, parseRealDeadline, parseHtmlNotices, parseRssItems } = require('../src/collector');
const { parseNewsRss, classifyTopic, tagExams } = require('../src/currentAffairs');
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

describe('No Fake Demo Jobs & All-States Source Registry', () => {
  test('seeds zero fake demo jobs by default while monitoring all 67 official boards', () => {
    const summary = getDashboardSummary(db);
    assert.equal(summary.metrics.curated_count, 0, 'fake future-dated demo jobs must NOT be seeded by default');
    assert.ok(summary.metrics.sources_total >= 115, `expected >= 115 multi-department sources, got ${summary.metrics.sources_total}`);
    assert.ok(summary.metrics.states_covered >= 30, 'expected all 28 states + Delhi + J&K');
    assert.ok(getStatesDirectory(db).length >= 31);
  });
});

describe('Strict Real-Time Active Vacancy Filter', () => {
  const today = '2026-12-31';

  test('rejects junk links, visitor counters, newsletters, results, admit cards, and old years', () => {
    const bad = [
      '1407464 विद्यार्थी',
      'ALL INDIA SAINIK SCHOOLS ENTRANCE EXAM AISSEE - 2023',
      'Annual Report 2011-2012',
      'Policy of Claims by NCS Investors',
      'Application Fee Information',
      'DAE Technology Bulletin',
      'Rajbhasha News Special',
      'Employer Registration Flowchart',
      'Eastern Region-I, Patna Recruitment',
      'Advt No. URSC:04:2026 - Download Admit card for CBT',
      'Advt No. ISRO:ICRB:02:2026 - Results of the interviews for CEPO posts',
      'Advt No. ISRO:ICRB:03:2026: Final/Revised Response Sheets for CBT',
      'Advt No. URSC:04:2026: The last date for receipt of application is extended till 20.11.2026',
      '(Law) ">Notice 6_ Provisionally selected for the post of OT (Law)',
      '(Law) ">Notice 7_ Closure notice for the post of OT (Law)',
    ];
    for (const title of bad) {
      const res = isValidActiveNotice(title, '', today);
      assert.equal(res.ok, false, `should reject: "${title}"`);
    }
  });

  test('accepts genuine active recruitment notices and extracts real deadline without faking missing dates', () => {
    const withDate = isValidActiveNotice('Recruitment of 120 Assistant Engineers — Last Date 25.01.2027', '', today);
    assert.equal(withDate.ok, true);
    assert.equal(withDate.deadline, '2027-01-25');
    assert.equal(parseRealDeadline('Apply before 15 Feb 2027'), '2027-02-15');

    const noDate = isValidActiveNotice('Advt No. 05/2026: Applications invited for Project Scientist positions', '', today);
    assert.equal(noDate.ok, true);
    assert.equal(noDate.deadline, null, 'must leave deadline null when not present instead of inventing +21 days');

    const html = `
      <a href="/jobs/ae.pdf">Recruitment Notification for 50 Assistant Engineers - Last Date 28.01.2027</a>
      <a href="/old.pdf">Download Admit Card for CBT Exam 2026</a>
      <a href="/counter">1407464 विद्यार्थी</a>
    `;
    const parsed = parseHtmlNotices(html, { portal_url: 'https://example.gov.in', feed_url: 'https://example.gov.in' }, today);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].application_end_date, '2027-01-28');

    const rss = `<rss><channel><item><title>Recruitment of 200 Graduate Apprentices 2026</title><link>https://example.gov.in/app.pdf</link></item></channel></rss>`;
    const parsedRss = parseRssItems(rss, { portal_url: 'https://example.gov.in' }, today);
    assert.equal(parsedRss.length, 1);
    assert.equal(parsedRss[0].application_end_date, null);
  });
});

describe('Daily Current Affairs Engine & API', () => {
  test('classifies India & World news and tags exams properly', () => {
    assert.equal(classifyTopic('RBI keeps repo rate unchanged in monetary policy review', 'National Affairs'), 'Economy & Banking');
    assert.equal(classifyTopic('ISRO launches earth observation satellite from Sriharikota', 'National Affairs'), 'Science & Tech');
    const tags = tagExams('Economy & Banking', 'India', 'RBI GDP inflation review');
    assert.ok(tags.includes('Banking'));
    assert.ok(tags.includes('UPSC CSE'));

    const xml = `<rss><channel>
      <item>
        <title>ISRO successfully launches next-generation navigation satellite NVS-03</title>
        <link>https://pib.gov.in/sample</link>
        <description>India expands NavIC constellation capabilities with indigenous cryogenic stage.</description>
        <pubDate>Thu, 31 Dec 2026 02:00:00 GMT</pubDate>
      </item>
    </channel></rss>`;
    const feed = { id: 'pib', name: 'PIB India', scope: 'India', defaultTopic: 'National Affairs' };
    const items = parseNewsRss(xml, feed, '2026-12-31');
    assert.equal(items.length, 1);
    assert.equal(items[0].topic, 'Science & Tech');
    assert.ok(items[0].exam_tags.includes('RRB'));
    assert.ok(insertCurrentAffair(db, items[0]));
  });

  test('serves /api/current-affairs with exam and scope filtering', async () => {
    const res = await fetch(`${baseUrl}/api/current-affairs?exam=RRB&scope=India`).then((r) => r.json());
    assert.ok(res.total >= 1);
    assert.ok(res.items[0].exam_tags.includes('RRB'));

    const jobsRes = queryJobs(db, {});
    assert.equal(jobsRes.total, 0);

    const html = await fetch(`${baseUrl}/`).then((r) => r.text());
    assert.match(html, /Current Affairs/);
    assert.ok(!/[\u0C00-\u0C7F\u0900-\u097F]/.test(html));
  });
});
