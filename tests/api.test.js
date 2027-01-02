'use strict';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { initDb, setDb, queryJobs, getDashboardSummary, getStatesDirectory, insertCurrentAffair, getDateWiseFeed, insertJob } = require('../src/db');
const { isValidActiveNotice, parseRealDeadline, parseHtmlNotices, parseRssItems } = require('../src/collector');
const { extractTextFromPdfBuffer } = require('../src/pdfText');
const { parseNewsRss, extractImageUrl, classifyTopic, tagExams } = require('../src/currentAffairs');
const caServerless = require('../api/current-affairs');
const tgPoster = require('../scripts/post-telegram');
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
    assert.ok(summary.metrics.sources_total >= 140, `expected >= 140 sources incl. all Zonal RRCs, got ${summary.metrics.sources_total}`);
    assert.ok(db.prepare('SELECT id FROM sources WHERE id = ?').get('rrcser'), 'rrcser (South Eastern Railway) must be monitored');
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

    // Early January bug fix: Dec 2026 recruitment drive closing Jan 2027 must be ACCEPTED in Jan 2027!
    const crossYear = isValidActiveNotice('RRC South Eastern Railway Act Apprentice Recruitment 2026 - Last Date 29.01.2027', '', '2027-01-02');
    assert.equal(crossYear.ok, true);
    assert.equal(crossYear.deadline, '2027-01-29');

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

  test('extracts real dates from FlateDecode PDF streams, dd-MMM-yyyy, ISO, and 2-date ranges', () => {
    const content = 'BT /F1 12 Tf (Recruitment for 45 Engineers. Last Date: 13-Mar-2027. Age Limit: 21 to 32 years.) Tj ET';
    const deflated = zlib.deflateSync(Buffer.from(content, 'latin1'));
    const pdfBuf = Buffer.concat([
      Buffer.from('%PDF-1.4\n1 0 obj\n<< /Length ' + deflated.length + ' /Filter /FlateDecode >>\nstream\n', 'latin1'),
      deflated,
      Buffer.from('\nendstream\nendobj\n%%EOF', 'latin1'),
    ]);
    const extracted = extractTextFromPdfBuffer(pdfBuf);
    assert.match(extracted, /45 Engineers/);
    assert.equal(parseRealDeadline(extracted, today), '2027-03-13');
    assert.equal(parseRealDeadline('Window: 05.12.2026 to 18.01.2027', today), '2027-01-18');
    assert.equal(parseRealDeadline('Closing date: 2027-02-20', today), '2027-02-20');

    // Missing published date MUST stay null (never falsely stamped today!)
    const undatedHtml = '<a href="/n.pdf">Recruitment Notification for Project Associate Positions</a>';
    const parsedUndated = parseHtmlNotices(undatedHtml, { portal_url: 'https://example.gov.in', feed_url: 'https://example.gov.in' }, today);
    assert.equal(parsedUndated.length, 1);
    assert.equal(parsedUndated[0].notification_date, null);

    // Date-wise feed groups null notification_date separately from Today
    insertJob(db, {
      id: 'test-undated-1', dedup_hash: 'h-undated-1', advt_no: 'T-01', title: 'Project Associate',
      organization: 'Test Org', org_short: 'TEST', department: 'R&D', category: 'PSUs & Engineering',
      state: 'All India', vacancies: 12, vacancy_breakdown: {}, qualification_levels: ['B.Tech / B.E.'],
      qualification_summary: 'B.Tech', eligibility_details: 'Test', min_age: 21, max_age: 35,
      age_reference_date: null, age_relaxation: {}, salary_scale: null, notification_date: null,
      application_start_date: null, application_end_date: '2027-03-13', fee_last_date: null,
      exam_date: null, fees: {}, selection_process: [], exam_details: 'Test',
      notification_pdf_url: 'https://example.gov.in', apply_url: 'https://example.gov.in',
      official_website: 'https://example.gov.in', source_id: 'isro', data_origin: 'live_official', tags: [],
    });
    const feed = getDateWiseFeed(db, {});
    assert.ok(feed.groups.some((g) => g.date === 'undated'));
    db.prepare('DELETE FROM jobs WHERE id = ?').run('test-undated-1');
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
        <media:content url="https://th-i.thgim.com/public/news/sample.jpg" medium="image" />
        <pubDate>Thu, 31 Dec 2026 02:00:00 GMT</pubDate>
      </item>
    </channel></rss>`;
    const feed = { id: 'pib', name: 'PIB India', scope: 'India', defaultTopic: 'National Affairs' };
    const items = parseNewsRss(xml, feed, '2026-12-31');
    assert.equal(items.length, 1);
    assert.equal(items[0].topic, 'Science & Tech');
    assert.equal(items[0].image_url, 'https://th-i.thgim.com/public/news/sample.jpg');
    assert.ok(items[0].exam_tags.includes('RRB'));
    assert.ok(insertCurrentAffair(db, items[0]));

    assert.equal(
      extractImageUrl('<media:thumbnail width="240" url="https://ichef.bbci.co.uk/news/240/cpsprodpb/abc.jpg" />'),
      'https://ichef.bbci.co.uk/news/800/cpsprodpb/abc.jpg'
    );
    assert.equal(
      extractImageUrl('<enclosure url="https://ddnews.gov.in/img/lead.jpg" type="image/jpeg" />'),
      'https://ddnews.gov.in/img/lead.jpg'
    );
    assert.equal(
      extractImageUrl('<description><![CDATA[<img src="https://example.gov.in/cover.png" /> Summary]]></description>'),
      'https://example.gov.in/cover.png'
    );
    assert.equal(extractImageUrl('<media:content url="https://example.com/1x1-pixel.gif" />'), null);
    assert.equal(extractImageUrl('<media:content url="javascript:alert(1)" />'), null);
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

  test('server sends CORS headers and handles OPTIONS preflight for cross-origin Vercel calls', async () => {
    const opt = await fetch(`${baseUrl}/api/health`, { method: 'OPTIONS' });
    assert.equal(opt.status, 204);
    assert.equal(opt.headers.get('access-control-allow-origin'), '*');
    assert.match(opt.headers.get('access-control-allow-methods') || '', /GET/);

    const getRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(getRes.status, 200);
    assert.equal(getRes.headers.get('access-control-allow-origin'), '*');
  });

  test('Vercel serverless api/current-affairs deduplicates, filters, and handles feed failures cleanly', async () => {
    caServerless.resetCache();
    const todayIso = new Date().toISOString();
    const fakeFeed = [{ id: 'test-f1', name: 'PIB Test', scope: 'India', defaultTopic: 'National Affairs', url: 'https://example.gov.in/rss' }];
    const mockXml = `<rss><channel>
      <item>
        <title>ISRO successfully launches next-generation weather satellite INSAT-4D</title>
        <link>https://example.gov.in/insat</link>
        <description>India enhances cyclone tracking with indigenous geostationary satellite payload.</description>
        <pubDate>${new Date(todayIso).toUTCString()}</pubDate>
      </item>
      <item>
        <title>ISRO successfully launches next-generation weather satellite INSAT-4D</title>
        <link>https://example.gov.in/insat-dup</link>
        <description>Duplicate entry should be deduplicated automatically.</description>
        <pubDate>${new Date(todayIso).toUTCString()}</pubDate>
      </item>
    </channel></rss>`;

    const bundle = await caServerless.fetchLiveCurrentAffairs({
      bypassCache: true,
      feeds: fakeFeed,
      fetchImpl: async () => ({ ok: true, text: async () => mockXml }),
    });
    assert.equal(bundle.feeds_live, 1);
    assert.equal(bundle.items.length, 1, 'duplicate headline should be removed');

    const filtered = caServerless.filterCurrentAffairs(bundle.items, { exam: 'UPSC CSE', scope: 'India', q: 'ISRO' }, bundle.today);
    assert.equal(filtered.total, 1);
    assert.ok(filtered.reading_minutes >= 1);
    assert.ok(filtered.exam_counts['UPSC CSE'] >= 1);

    // Mock OPTIONS request on serverless handler
    const headers = {};
    let body = '';
    const mockRes = {
      statusCode: 0,
      setHeader(k, v) { headers[k.toLowerCase()] = v; },
      end(s) { body = s || ''; },
    };
    await caServerless({ method: 'OPTIONS', url: '/api/current-affairs' }, mockRes);
    assert.equal(mockRes.statusCode, 204);
    assert.equal(headers['access-control-allow-origin'], '*');
    assert.equal(body, '');
  });

  test('Telegram auto-poster formats job & Current Affairs messages with deep links back to the site', () => {
    const jobMsg = tgPoster.formatJobMessage({
      id: 'isro-sc-2027',
      title: 'Recruitment of Scientist / Engineer <SC>',
      organization: 'ISRO',
      org_short: 'ISRO',
      state: 'All India',
      category: 'PSUs & Engineering',
      vacancies: 45,
      qualification_summary: 'B.Tech / B.E.',
      notification_date: '2027-01-02',
      application_end_date: '2027-02-10',
      is_date_verified: true,
    });
    assert.equal(jobMsg.parse_mode, 'HTML');
    assert.match(jobMsg.text, /&lt;SC&gt;/);
    assert.equal(jobMsg.reply_markup.inline_keyboard[0][0].url, 'https://governmentjobupdates.vercel.app/?job=isro-sc-2027');
    assert.match(jobMsg.reply_markup.inline_keyboard[1][0].url, /whatsapp\.com\/channel\/0029VbEjDqlEquiUbxj8Cs3w/);

    const caMsg = tgPoster.formatCurrentAffairsMessage([
      { scope: 'India', topic: 'Economy & Banking', title: 'RBI releases financial stability report' },
    ], '2027-01-02');
    assert.equal(caMsg.reply_markup.inline_keyboard[0][0].url, 'https://governmentjobupdates.vercel.app/#/current-affairs');
    assert.match(caMsg.text, /RBI releases financial stability report/);
  });
});
