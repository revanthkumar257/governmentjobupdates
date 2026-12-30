'use strict';

const crypto = require('node:crypto');
const { config, getTodayIST, addDays } = require('./config');
const { getDb, insertJob, getSources } = require('./db');
const { makeHash } = require('./seed');

const RECRUITMENT_KEYWORDS = /\b(recruitment|vacancy|vacancies|notification|advt|advertisement|examination|exam|application|apply|hiring|walk-in|apprentice|officer|assistant|clerk|engineer|constable|inspector|scientist|teacher|nurse|probationary)\b/i;

const CAPTCHA_SIGNALS = /captcha|cloudflare|turnstile|hcaptcha|recaptcha|verify you are human|access denied|attention required/i;

let syncInProgress = false;
let schedulerTimer = null;

function decodeHtmlEntities(str = '') {
  return String(str)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveUrl(href, baseUrl) {
  try {
    return new URL(href, baseUrl).toString();
  } catch {
    return baseUrl;
  }
}

function inferQualifications(text) {
  const found = [];
  if (/\b(10th|matric|sslc|class\s*x)\b/i.test(text)) found.push('10th Pass');
  if (/\b(12th|10\+2|hsc|higher secondary|intermediate)\b/i.test(text)) found.push('12th Pass');
  if (/\b(iti|diploma|polytechnic)\b/i.test(text)) found.push('ITI / Diploma');
  if (/\b(b\.?tech|b\.?e\.?|engineering)\b/i.test(text)) found.push('B.Tech / B.E.');
  if (/\b(mbbs|nursing|b\.?sc\s*nursing|gnm|medical|doctor|pharmac)\b/i.test(text)) found.push('Medical / Nursing');
  if (/\b(llb|law|advocate|legal)\b/i.test(text)) found.push('Law (LLB)');
  if (/\b(m\.?sc|m\.?com|m\.?a\.?|mba|mca|post graduate|master)\b/i.test(text)) found.push('Post Graduate');
  if (/\b(b\.?sc|science)\b/i.test(text)) found.push('Science Graduate');
  if (/\b(commerce|b\.?com|ca|cfa|finance|account)\b/i.test(text)) found.push('Commerce / Finance');
  if (found.length === 0 || /\b(graduate|degree|bachelor)\b/i.test(text)) found.push('Any Graduate');
  return Array.from(new Set(found));
}

function parseVacancyCount(text) {
  const match = text.match(/(\d{1,3}(?:,\d{2,3})+|\d{1,5})\s*(?:posts?|vacanc(?:y|ies)|seats?)/i);
  if (!match) return null;
  const num = Number(match[1].replace(/,/g, ''));
  return Number.isFinite(num) && num > 0 && num < 500000 ? num : null;
}

function parseRssItems(xml, source) {
  const items = [];
  const blockRegex = /<(?:item|entry)\b[^>]*>([\s\S]*?)<\/(?:item|entry)>/gi;
  let match;
  while ((match = blockRegex.exec(xml)) !== null) {
    const block = match[1];
    const titleMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const linkMatch = block.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i) || block.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
    const descMatch = block.match(/<(?:description|summary|content)[^>]*>([\s\S]*?)<\/(?:description|summary|content)>/i);
    const dateMatch = block.match(/<(?:pubDate|published|updated)[^>]*>([\s\S]*?)<\/(?:pubDate|published|updated)>/i);

    const title = decodeHtmlEntities(titleMatch ? titleMatch[1] : '');
    const rawLink = decodeHtmlEntities(linkMatch ? linkMatch[1] : source.portal_url);
    const description = decodeHtmlEntities(descMatch ? descMatch[1] : '');
    if (!title || title.length < 10) continue;
    if (!RECRUITMENT_KEYWORDS.test(`${title} ${description}`)) continue;

    let notificationDate = getTodayIST();
    if (dateMatch) {
      const parsed = new Date(decodeHtmlEntities(dateMatch[1]));
      if (!Number.isNaN(parsed.getTime())) {
        notificationDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(parsed);
      }
    }

    items.push({
      title: title.slice(0, 180),
      url: resolveUrl(rawLink, source.portal_url),
      description: description.slice(0, 600),
      notification_date: notificationDate,
    });
  }
  return items.slice(0, 15);
}

function parseHtmlNotices(html, source) {
  const items = [];
  const seen = new Set();
  const linkRegex = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = linkRegex.exec(html)) !== null) {
    const href = match[1].trim();
    if (/^(javascript:|mailto:|tel:)/i.test(href)) continue;
    const text = decodeHtmlEntities(match[2]);
    if (text.length < 18 || text.length > 220) continue;
    if (!RECRUITMENT_KEYWORDS.test(text) && !/\.pdf(\?|$)/i.test(href)) continue;
    if (/login|register|forgot|home|about|contact|rti|tender|archive|privacy/i.test(text)) continue;

    const fullUrl = resolveUrl(href, source.feed_url || source.portal_url);
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    items.push({
      title: text.slice(0, 180),
      url: fullUrl,
      description: `Automatically collected notice from ${source.name} (${source.short_name}). Verify full eligibility, fee structure, and closing dates in the official PDF.`,
      notification_date: getTodayIST(),
    });
    if (items.length >= 12) break;
  }
  return items;
}

function buildLiveJobRecord(item, source) {
  const today = getTodayIST();
  const combined = `${item.title} ${item.description}`;
  const advtMatch = combined.match(/\b(?:advt|advertisement|notice|cen|crp|no)\.?\s*[:#-]?\s*([A-Z0-9][A-Z0-9/\-]{2,22})/i);
  const advtNo = advtMatch ? advtMatch[1].toUpperCase() : `${source.short_name}-${today.replace(/-/g, '')}`;
  const dedupHash = makeHash(advtNo, item.title, source.name);
  const shortId = crypto.createHash('sha1').update(dedupHash).digest('hex').slice(0, 10);
  const isPdf = /\.pdf(\?|$)/i.test(item.url);

  return {
    id: `live-${source.id}-${shortId}`,
    dedup_hash: dedupHash,
    advt_no: advtNo,
    title: item.title,
    organization: source.name,
    org_short: source.short_name,
    department: source.category,
    category: source.category,
    state: source.state,
    vacancies: parseVacancyCount(combined),
    vacancy_breakdown: {},
    qualification_levels: inferQualifications(combined),
    qualification_summary: 'Check official notification PDF for exact qualification and experience criteria.',
    eligibility_details: item.description || `Collected directly from ${source.name}. Please verify exact educational qualification, age cutoff, domicile rules, and reservation breakdown in the official notice.`,
    min_age: 18,
    max_age: 35,
    age_reference_date: item.notification_date,
    age_relaxation: {
      'OBC (NCL)': '3 years (confirm in notice)',
      'SC / ST': '5 years (confirm in notice)',
      'PwBD': '10 years (confirm in notice)',
    },
    salary_scale: 'Refer to Official Notification',
    notification_date: item.notification_date,
    application_start_date: item.notification_date,
    application_end_date: addDays(item.notification_date, 21),
    fee_last_date: addDays(item.notification_date, 21),
    exam_date: null,
    fees: {
      Note: 'Verify exact category-wise fee in official notification PDF',
      mode: 'Official Portal',
    },
    selection_process: ['Refer to Official Notification'],
    exam_details: 'Automatically discovered from the official portal feed. Open the Official Notification PDF for complete syllabus, exam scheme, and selection stages.',
    notification_pdf_url: isPdf ? item.url : source.portal_url,
    apply_url: isPdf ? source.portal_url : item.url,
    official_website: source.portal_url,
    source_id: source.id,
    data_origin: 'live_official',
    tags: ['Live Official', source.short_name, source.category],
  };
}

async function fetchSource(source, db) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.SYNC_TIMEOUT_MS);
  const checkedAt = new Date().toISOString();

  try {
    const response = await fetch(source.feed_url, {
      method: 'GET',
      headers: {
        'User-Agent': config.FETCH_USER_AGENT,
        Accept: source.feed_type === 'rss'
          ? 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9'
          : 'text/html, application/xhtml+xml;q=0.9',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      const status = response.status === 403 || response.status === 429 ? 'blocked_or_captcha' : 'unreachable';
      const msg = `HTTP ${response.status} ${response.statusText || ''}`.trim();
      db.prepare('UPDATE sources SET last_checked_at = ?, last_status = ?, last_message = ? WHERE id = ?')
        .run(checkedAt, status, msg, source.id);
      return { id: source.id, name: source.short_name, status, added: 0, duplicates: 0, message: msg };
    }

    const body = await response.text();
    if (CAPTCHA_SIGNALS.test(body.slice(0, 4000)) && body.length < 25000) {
      const msg = 'Portal presented an anti-bot/CAPTCHA gate — open portal manually.';
      db.prepare('UPDATE sources SET last_checked_at = ?, last_status = ?, last_message = ? WHERE id = ?')
        .run(checkedAt, 'blocked_or_captcha', msg, source.id);
      return { id: source.id, name: source.short_name, status: 'blocked_or_captcha', added: 0, duplicates: 0, message: msg };
    }

    const parsed = source.feed_type === 'rss' || /<rss|<feed/i.test(body.slice(0, 500))
      ? parseRssItems(body, source)
      : parseHtmlNotices(body, source);

    let added = 0;
    let duplicates = 0;
    for (const item of parsed) {
      const job = buildLiveJobRecord(item, source);
      if (insertJob(db, job, { ignoreDuplicates: true })) {
        added += 1;
      } else {
        duplicates += 1;
      }
    }

    const msg = parsed.length
      ? `Checked live feed: ${parsed.length} matching notice(s), ${added} new, ${duplicates} already tracked.`
      : 'Portal reachable, no new recruitment links matched parser patterns.';

    db.prepare(`
      UPDATE sources
      SET last_checked_at = ?, last_status = 'live', last_message = ?, items_found_total = items_found_total + ?
      WHERE id = ?
    `).run(checkedAt, msg, added, source.id);

    return { id: source.id, name: source.short_name, status: 'live', added, duplicates, message: msg };
  } catch (err) {
    const isAbort = err && err.name === 'AbortError';
    const msg = isAbort
      ? `Timed out after ${config.SYNC_TIMEOUT_MS / 1000}s`
      : `Unreachable (${err?.cause?.code || err?.code || err?.message || 'network error'})`;

    db.prepare('UPDATE sources SET last_checked_at = ?, last_status = ?, last_message = ? WHERE id = ?')
      .run(checkedAt, 'unreachable', msg, source.id);
    return { id: source.id, name: source.short_name, status: 'unreachable', added: 0, duplicates: 0, message: msg };
  } finally {
    clearTimeout(timeout);
  }
}

async function runSync({ reason = 'manual', sourceIds = null } = {}) {
  if (syncInProgress) {
    return { skipped: true, reason: 'A sync run is already in progress.' };
  }

  syncInProgress = true;
  const db = getDb();
  const startedAt = new Date().toISOString();
  const runInfo = db.prepare(`
    INSERT INTO sync_runs (started_at, reason, status)
    VALUES (?, ?, 'running')
  `).run(startedAt, reason);
  const runId = Number(runInfo.lastInsertRowid);

  try {
    let sources = getSources(db).filter((s) => s.enabled);
    if (Array.isArray(sourceIds) && sourceIds.length > 0) {
      const allowed = new Set(sourceIds);
      sources = sources.filter((s) => allowed.has(s.id));
    }

    const summary = [];
    // Run in small polite batches of 4 concurrent requests
    for (let i = 0; i < sources.length; i += 4) {
      const batch = sources.slice(i, i + 4);
      const results = await Promise.all(batch.map((src) => fetchSource(src, db)));
      summary.push(...results);
    }

    const sourcesLive = summary.filter((s) => s.status === 'live').length;
    const sourcesUnreachable = summary.filter((s) => s.status !== 'live').length;
    const newJobsAdded = summary.reduce((acc, s) => acc + s.added, 0);
    const duplicatesSkipped = summary.reduce((acc, s) => acc + s.duplicates, 0);
    const status = sourcesLive === 0 && summary.length > 0 ? 'offline_or_blocked' : sourcesUnreachable > 0 ? 'partial' : 'success';
    const finishedAt = new Date().toISOString();

    db.prepare(`
      UPDATE sync_runs
      SET finished_at = ?, status = ?, sources_checked = ?, sources_live = ?,
          sources_unreachable = ?, new_jobs_added = ?, duplicates_skipped = ?, summary_json = ?
      WHERE id = ?
    `).run(
      finishedAt,
      status,
      summary.length,
      sourcesLive,
      sourcesUnreachable,
      newJobsAdded,
      duplicatesSkipped,
      JSON.stringify(summary),
      runId
    );

    return {
      run_id: runId,
      started_at: startedAt,
      finished_at: finishedAt,
      reason,
      status,
      sources_checked: summary.length,
      sources_live: sourcesLive,
      sources_unreachable: sourcesUnreachable,
      new_jobs_added: newJobsAdded,
      duplicates_skipped: duplicatesSkipped,
      summary,
    };
  } finally {
    syncInProgress = false;
  }
}

function getSyncState() {
  const intervalMs = config.AUTO_SYNC_INTERVAL_HOURS * 3600 * 1000;
  return {
    in_progress: syncInProgress,
    auto_sync_enabled: config.AUTO_SYNC_ENABLED,
    interval_hours: config.AUTO_SYNC_INTERVAL_HOURS,
    next_scheduled_hint: config.AUTO_SYNC_ENABLED ? `Every ${config.AUTO_SYNC_INTERVAL_HOURS} hours` : 'Disabled',
    interval_ms: intervalMs,
  };
}

function startScheduler() {
  if (!config.AUTO_SYNC_ENABLED || schedulerTimer) return;
  const intervalMs = config.AUTO_SYNC_INTERVAL_HOURS * 3600 * 1000;

  if (config.AUTO_SYNC_ON_START) {
    setTimeout(() => {
      runSync({ reason: 'startup' }).catch(() => {});
    }, 3000);
  }

  schedulerTimer = setInterval(() => {
    runSync({ reason: 'scheduled' }).catch(() => {});
  }, intervalMs);

  if (schedulerTimer.unref) schedulerTimer.unref();
}

function stopScheduler() {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}

module.exports = {
  runSync,
  getSyncState,
  startScheduler,
  stopScheduler,
  parseRssItems,
  parseHtmlNotices,
};
