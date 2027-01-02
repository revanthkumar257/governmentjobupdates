'use strict';

const crypto = require('node:crypto');
const { config, getTodayIST, diffDays } = require('./config');

const CA_FEEDS = [
  { id: 'pib', name: 'PIB India (Official Govt)', scope: 'India', defaultTopic: 'Polity & Governance', url: 'https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3' },
  { id: 'ddnews', name: 'DD News (India & World)', scope: 'India', defaultTopic: 'National Affairs', url: 'https://ddnews.gov.in/en/feed/' },
  { id: 'hindu-national', name: 'The Hindu — National', scope: 'India', defaultTopic: 'National Affairs', url: 'https://www.thehindu.com/news/national/feeder/default.rss' },
  { id: 'hindu-intl', name: 'The Hindu — International', scope: 'World', defaultTopic: 'International', url: 'https://www.thehindu.com/news/international/feeder/default.rss' },
  { id: 'hindu-economy', name: 'The Hindu — Economy', scope: 'India', defaultTopic: 'Economy & Banking', url: 'https://www.thehindu.com/business/Economy/feeder/default.rss' },
  { id: 'hindu-science', name: 'The Hindu — Science', scope: 'India', defaultTopic: 'Science & Tech', url: 'https://www.thehindu.com/sci-tech/science/feeder/default.rss' },
  { id: 'bbc-world', name: 'BBC World News', scope: 'World', defaultTopic: 'International', url: 'https://feeds.bbci.co.uk/news/world/rss.xml' },
  { id: 'gnews-india', name: 'Google News — India', scope: 'India', defaultTopic: 'National Affairs', url: 'https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en' },
];

const EXAM_TIPS = {
  'Polity & Governance': 'Key focus: Constitutional articles, Ministries, Acts, Bills, and Supreme Court verdicts (high weightage in UPSC & State PSC Prelims).',
  'Economy & Banking': 'Key focus: RBI repo rate, GDP estimates, inflation (CPI/WPI), Union Budget, GST, and banking schemes (crucial for IBPS/SBI/RBI & UPSC GS-III).',
  'International': 'Key focus: Bilateral summits, treaties, UN/G20/BRICS/QUAD grouping, and map locations (UPSC Prelims & Defence CDS/AFCAT).',
  'Science & Tech': 'Key focus: ISRO launches, DRDO systems, AI/semiconductor missions, vaccines & space discoveries (UPSC, SSC CGL & RRB NTPC).',
  'Defence & Security': 'Key focus: Joint military exercises, indigenous weapons, ranks, headquarters & naval commissions (CDS, AFCAT, NDA & SSC).',
  'Environment': 'Key focus: National parks, Ramsar sites, climate summits (COP), IUCN status & renewable targets (UPSC & State PSCs).',
  'Sports & Awards': 'Key focus: Winners, host cities, Padma/Nobel/Bharat Ratna awards, indices & appointments (direct 1-liner MCQs in SSC CGL & RRB).',
  'National Affairs': 'Key focus: Central welfare schemes, infrastructure projects, railways, state initiatives & official launches (useful across all exams).',
};

function decodeEntities(str = '') {
  return String(str)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function classifyTopic(text, fallback) {
  if (/\b(rbi|gdp|inflation|cpi|wpi|repo|budget|tax|gst|fiscal|bank|imf|world bank|rupee|export|import|trade|sebi|stock|economy|economic|monetary|credit)\b/i.test(text)) return 'Economy & Banking';
  if (/\b(isro|drdo|satellite|rocket|space|quantum|ai\b|artificial intelligence|semiconductor|vaccine|nasa|genome|biotech|science|cyber|5g|6g)\b/i.test(text)) return 'Science & Tech';
  if (/\b(army|navy|air force|missile|exercise|defence|defense|military|submarine|aircraft|warship|coast guard|border|security)\b/i.test(text)) return 'Defence & Security';
  if (/\b(climate|cop\d+|emission|tiger|wildlife|forest|ramsar|wetland|cyclone|flood|solar|renewable|carbon|pollution|biodiversity|environment)\b/i.test(text)) return 'Environment';
  if (/\b(award|nobel|padma|oscar|cricket|olympic|champion|tournament|trophy|medal|index|ranking|appointed|appointment|chairman|governor|ceo|president\s+of|sport)\b/i.test(text)) return 'Sports & Awards';
  if (/\b(parliament|supreme court|bill|act|amendment|constitution|ministry|cabinet|policy|scheme|election|eci|governor|chief minister|yojana|portal|high court|commission)\b/i.test(text)) return 'Polity & Governance';
  if (/\b(un\b|nato|g20|brics|quad|summit|bilateral|treaty|embassy|foreign|diplomat|russia|china|usa|israel|iran|ukraine|europe|trump|modi.*visit|world)\b/i.test(text)) return 'International';
  return fallback || 'National Affairs';
}

function tagExams(topic, scope, text) {
  const tags = new Set();
  if (topic === 'Polity & Governance') { tags.add('UPSC CSE'); tags.add('State PSCs'); tags.add('SSC CGL'); }
  if (topic === 'Economy & Banking') { tags.add('Banking'); tags.add('UPSC CSE'); tags.add('SSC CGL'); tags.add('State PSCs'); }
  if (topic === 'International') { tags.add('UPSC CSE'); tags.add('Defence'); tags.add('State PSCs'); }
  if (topic === 'Science & Tech') { tags.add('UPSC CSE'); tags.add('RRB'); tags.add('SSC CGL'); tags.add('Defence'); }
  if (topic === 'Defence & Security') { tags.add('Defence'); tags.add('UPSC CSE'); tags.add('SSC CGL'); tags.add('RRB'); }
  if (topic === 'Environment') { tags.add('UPSC CSE'); tags.add('State PSCs'); tags.add('RRB'); }
  if (topic === 'Sports & Awards') { tags.add('SSC CGL'); tags.add('RRB'); tags.add('Banking'); tags.add('State PSCs'); }
  if (topic === 'National Affairs') { tags.add('SSC CGL'); tags.add('State PSCs'); tags.add('RRB'); tags.add('UPSC CSE'); }
  if (/\b(railway|train|vande bharat|metro|highway|expressway|port|airport|infrastructure|bridge)\b/i.test(text)) tags.add('RRB');
  if (/\b(bank|rbi|sbi|nabard|sebi|insurance|upi|loan|deposit|fintech)\b/i.test(text)) tags.add('Banking');
  if (scope === 'World') tags.add('UPSC CSE');
  return Array.from(tags);
}

function isCleanNewsTitle(title) {
  if (!title || title.length < 24 || title.length > 260) return false;
  if (/[\u0900-\u0DFF]/.test(title)) return false; // universal English
  if (/\b(horoscope|astrology|bollywood|box office|gossip|celebrity|biggboss|bigg boss|recipe|diet tips|viral video|meme|quiz of the day|crossword)\b/i.test(title)) return false;
  return true;
}

function extractImageUrl(block = '') {
  const candidates = [];
  const mediaMatches = block.matchAll(/<media:(?:content|thumbnail)\b[^>]*\burl=["']([^"']+)["'][^>]*>/gi);
  for (const m of mediaMatches) candidates.push(m[1]);
  const encMatch = block.match(/<enclosure\b[^>]*\burl=["']([^"']+)["'][^>]*\btype=["']image\/[^"']+["'][^>]*>/i)
    || block.match(/<enclosure\b[^>]*\btype=["']image\/[^"']+["'][^>]*\burl=["']([^"']+)["'][^>]*>/i);
  if (encMatch) candidates.push(encMatch[1]);
  const rawDesc = block.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  const imgMatch = rawDesc.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i);
  if (imgMatch) candidates.push(imgMatch[1]);

  for (let raw of candidates) {
    let url = String(raw || '')
      .replace(/&amp;/g, '&')
      .replace(/&#38;/g, '&')
      .trim();
    if (!/^https?:\/\//i.test(url)) continue;
    if (/(1x1|pixel|spacer|feedburner|doubleclick|googlesyndication|gravatar|favicon)/i.test(url)) continue;
    // Upgrade small BBC RSS thumbnails (e.g. /240/) to crisp card resolution
    if (/ichef\.bbci\.co\.uk\/ace\/standard\/\d+\//i.test(url)) {
      url = url.replace(/\/ace\/standard\/\d+\//i, '/ace/standard/800/');
    }
    if (/ichef\.bbci\.co\.uk\/news\/\d+\//i.test(url)) {
      url = url.replace(/\/news\/\d+\//i, '/news/800/');
    }
    return url;
  }
  return null;
}

function parseNewsRss(xml, feed, today = getTodayIST()) {
  const items = [];
  const blockRegex = /<(?:item|entry)\b[^>]*>([\s\S]*?)<\/(?:item|entry)>/gi;
  let match;
  while ((match = blockRegex.exec(xml)) !== null) {
    const block = match[1];
    const titleMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const linkMatch = block.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i) || block.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
    const descMatch = block.match(/<(?:description|summary|content)[^>]*>([\s\S]*?)<\/(?:description|summary|content)>/i);
    const dateMatch = block.match(/<(?:pubDate|published|updated)[^>]*>([\s\S]*?)<\/(?:pubDate|published|updated)>/i);

    const title = decodeEntities(titleMatch ? titleMatch[1] : '').replace(/\s+-\s+[^-]{2,40}$/, '');
    if (!isCleanNewsTitle(title)) continue;

    const url = decodeEntities(linkMatch ? linkMatch[1] : '');
    if (!/^https?:\/\//i.test(url)) continue;

    let summary = decodeEntities(descMatch ? descMatch[1] : '').slice(0, 320);
    if (!summary || summary.length < 20) {
      summary = `Reported by ${feed.name}. Open the original article for full factual details and background context.`;
    }

    let pubDate = today;
    let pubIso = new Date().toISOString();
    if (dateMatch) {
      const dt = new Date(decodeEntities(dateMatch[1]));
      if (!Number.isNaN(dt.getTime())) {
        pubIso = dt.toISOString();
        pubDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(dt);
        if (diffDays(pubDate, today) > 7 || diffDays(today, pubDate) > 1) continue; // Only fresh last-7-days news!
      }
    }

    const combined = `${title} ${summary}`;
    const topic = classifyTopic(combined, feed.defaultTopic);
    const examTags = tagExams(topic, feed.scope, combined);
    const dedupHash = crypto.createHash('sha256').update(title.toLowerCase().replace(/[^a-z0-9]+/g, '')).digest('hex');
    const imageUrl = extractImageUrl(block);

    items.push({
      id: `ca-${feed.id}-${dedupHash.slice(0, 10)}`,
      dedup_hash: dedupHash,
      title,
      summary,
      exam_tip: EXAM_TIPS[topic] || EXAM_TIPS['National Affairs'],
      source_name: feed.name,
      article_url: url,
      image_url: imageUrl,
      published_date: pubDate,
      published_at: pubIso,
      scope: feed.scope,
      topic,
      exam_tags: examTags,
      data_origin: 'live_rss',
    });

    if (items.length >= 10) break;
  }
  return items;
}

async function fetchCaFeed(feed, db) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(config.SYNC_TIMEOUT_MS, 10000));
  try {
    const res = await fetch(feed.url, {
      headers: { 'User-Agent': config.FETCH_USER_AGENT, Accept: 'application/rss+xml, application/xml, text/xml;q=0.9' },
      signal: controller.signal,
    });
    if (!res.ok) return { id: feed.id, ok: false, added: 0, error: `HTTP ${res.status}` };
    const xml = await res.text();
    const parsed = parseNewsRss(xml, feed);
    const { insertCurrentAffair } = require('./db');
    let added = 0;
    for (const item of parsed) {
      if (insertCurrentAffair(db, item)) added += 1;
    }
    return { id: feed.id, ok: true, found: parsed.length, added };
  } catch (err) {
    return { id: feed.id, ok: false, added: 0, error: err?.message || 'unreachable' };
  } finally {
    clearTimeout(timer);
  }
}

async function syncCurrentAffairs(db) {
  const results = [];
  for (let i = 0; i < CA_FEEDS.length; i += 4) {
    const batch = CA_FEEDS.slice(i, i + 4);
    results.push(...await Promise.all(batch.map((f) => fetchCaFeed(f, db))));
  }
  // Keep only last 14 days so the database stays crisp and fast
  const today = getTodayIST();
  const cutoff = new Date(Date.UTC(...today.split('-').map((n, idx) => idx === 1 ? Number(n) - 1 : Number(n))) - 14 * 86400000).toISOString().slice(0, 10);
  db.prepare('DELETE FROM current_affairs WHERE published_date < ?').run(cutoff);
  return {
    feeds_checked: results.length,
    feeds_live: results.filter((r) => r.ok).length,
    added: results.reduce((a, r) => a + r.added, 0),
    results,
  };
}

module.exports = {
  CA_FEEDS,
  parseNewsRss,
  extractImageUrl,
  syncCurrentAffairs,
  classifyTopic,
  tagExams,
};
