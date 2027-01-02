'use strict';

const { getTodayIST, addDays } = require('../src/config');
const { CA_FEEDS, parseNewsRss } = require('../src/currentAffairs');

const CACHE_TTL_MS = 3 * 60 * 1000; // 3-minute warm-container cache
const FEED_TIMEOUT_MS = 6500;
const USER_AGENT = process.env.FETCH_USER_AGENT || 'Mozilla/5.0 (compatible; governmentjobupdates/3.0; +https://governmentjobupdates.vercel.app)';

let cachedBundle = null;
let cachedAt = 0;

function filterCurrentAffairs(allItems, { exam = 'all', topic = 'all', scope = 'all', days = 7, date = '', q = '' } = {}, today = getTodayIST()) {
  let items = allItems.slice();

  if (date) {
    items = items.filter((a) => a.published_date === date);
  } else if (days && days !== 'all') {
    const cutoff = addDays(today, -(Math.max(1, Number(days) || 7) - 1));
    items = items.filter((a) => a.published_date >= cutoff);
  }

  if (topic && topic !== 'all') {
    items = items.filter((a) => a.topic === topic);
  }
  if (scope && scope !== 'all') {
    items = items.filter((a) => a.scope === scope);
  }
  if (exam && exam !== 'all') {
    const needle = String(exam).toLowerCase();
    items = items.filter((a) => (a.exam_tags || []).some((t) => String(t).toLowerCase().includes(needle)));
  }
  if (q) {
    const like = String(q).trim().toLowerCase();
    items = items.filter((a) => `${a.title} ${a.summary} ${a.topic} ${a.source_name}`.toLowerCase().includes(like));
  }

  const totalWords = items.reduce((sum, a) => sum + (`${a.title} ${a.summary} ${a.exam_tip || ''}`).split(/\s+/).length, 0);
  const readingMinutes = Math.max(1, Math.round(totalWords / 150));

  const topicCounts = {};
  const examCounts = {};
  const weekCutoff = addDays(today, -6);
  for (const a of allItems) {
    if (a.published_date < weekCutoff) continue;
    topicCounts[a.topic] = (topicCounts[a.topic] || 0) + 1;
    for (const tag of a.exam_tags || []) {
      examCounts[tag] = (examCounts[tag] || 0) + 1;
    }
  }

  return {
    today,
    total: items.length,
    reading_minutes: readingMinutes,
    topic_counts: topicCounts,
    exam_counts: examCounts,
    items,
  };
}

async function fetchSingleFeed(feed, today, fetchImpl = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FEED_TIMEOUT_MS);
  try {
    const res = await fetchImpl(feed.url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/rss+xml, application/xml, text/xml;q=0.9',
      },
      signal: controller.signal,
    });
    if (!res.ok) return { id: feed.id, ok: false, items: [], error: `HTTP ${res.status}` };
    const xml = await res.text();
    const items = parseNewsRss(xml, feed, today);
    return { id: feed.id, ok: true, items };
  } catch (err) {
    return { id: feed.id, ok: false, items: [], error: err?.message || 'unreachable' };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLiveCurrentAffairs({ fresh = false, fetchImpl = fetch, feeds = CA_FEEDS, bypassCache = false } = {}) {
  const now = Date.now();
  if (!fresh && !bypassCache && cachedBundle && now - cachedAt < CACHE_TTL_MS) {
    return { ...cachedBundle, cache_hit: true };
  }

  const today = getTodayIST();
  const settled = await Promise.all(feeds.map((feed) => fetchSingleFeed(feed, today, fetchImpl)));

  const seen = new Set();
  const items = [];
  for (const r of settled) {
    if (!r.ok) continue;
    for (const item of r.items) {
      if (seen.has(item.dedup_hash)) continue;
      seen.add(item.dedup_hash);
      items.push(item);
    }
  }

  items.sort((a, b) =>
    String(b.published_date || '').localeCompare(String(a.published_date || '')) ||
    String(b.published_at || '').localeCompare(String(a.published_at || ''))
  );

  const bundle = {
    today,
    fetched_at: new Date().toISOString(),
    feeds_checked: settled.length,
    feeds_live: settled.filter((r) => r.ok).length,
    items,
    today_count: items.filter((a) => a.published_date === today).length,
    week_count: items.filter((a) => a.published_date >= addDays(today, -6)).length,
    live: true,
    cache_hit: false,
  };

  if (bundle.feeds_live > 0 && !bypassCache) {
    cachedBundle = bundle;
    cachedAt = now;
  }

  return bundle;
}

function getQueryParams(req) {
  try {
    const url = new URL(req.url || '/api/current-affairs', 'https://governmentjobupdates.vercel.app');
    return Object.fromEntries(url.searchParams.entries());
  } catch {
    return req.query || {};
  }
}

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function send(res, status, payload, cacheHeader) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (cacheHeader) res.setHeader('Cache-Control', cacheHeader);
  res.end(JSON.stringify(payload));
}

async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== 'GET') {
    send(res, 405, { error: 'Method not allowed' }, 'no-store');
    return;
  }

  const sp = getQueryParams(req);
  const fresh = sp.fresh === '1' || sp.fresh === 'true';

  try {
    const bundle = await fetchLiveCurrentAffairs({ fresh });
    if (bundle.feeds_live === 0) {
      send(res, 503, { error: 'Live news feeds temporarily unavailable', feeds_checked: bundle.feeds_checked, feeds_live: 0 }, 'no-store');
      return;
    }

    const filtered = filterCurrentAffairs(bundle.items, {
      exam: sp.exam || 'all',
      topic: sp.topic || 'all',
      scope: sp.scope || 'all',
      days: sp.days || 7,
      date: sp.date || '',
      q: sp.q || '',
    }, bundle.today);

    const cacheHeader = fresh
      ? 'no-store'
      : 'public, s-maxage=300, stale-while-revalidate=600';

    send(res, 200, {
      ...filtered,
      live: true,
      fetched_at: bundle.fetched_at,
      feeds_checked: bundle.feeds_checked,
      feeds_live: bundle.feeds_live,
      today_count: bundle.today_count,
      week_count: bundle.week_count,
      cache_hit: bundle.cache_hit,
    }, cacheHeader);
  } catch (err) {
    send(res, 500, { error: err?.message || 'Failed to fetch live current affairs' }, 'no-store');
  }
}

handler.fetchLiveCurrentAffairs = fetchLiveCurrentAffairs;
handler.filterCurrentAffairs = filterCurrentAffairs;
handler.resetCache = () => { cachedBundle = null; cachedAt = 0; };

module.exports = handler;
