'use strict';

const crypto = require('node:crypto');
const { config, getTodayIST, diffDays } = require('./config');
const { getDb, insertJob, getSources } = require('./db');
const { makeHash } = require('./seed');
const { syncCurrentAffairs } = require('./currentAffairs');
const { fetchPdfText } = require('./pdfText');

const ACTIVE_VACANCY_KEYWORDS = /\b(recruitment|vacanc(?:y|ies)|advt|advertisement|walk[-\s]?in|apprentice(?:ship)?|applications?\s+(?:are\s+)?invited|apply\s+online|engagement\s+of|post(?:s)?\s+of|hiring|job\s+opening|executive\s+trainee|management\s+trainee|graduate\s+trainee|project\s+(?:scientist|associate|fellow|engineer)|young\s+professional|junior\s+research\s+fellow|jrf|medical\s+officer|nursing\s+officer|assistant\s+engineer|junior\s+engineer|constable|sub[-\s]?inspector|probationary\s+officer|clerk|stenographer|specialist\s+officer|consultant(?:s)?\s+for)\b/i;

const REJECT_PATTERNS = new RegExp([
  // Completed / closed / post-application exam lifecycle notices
  'closure\\s+notice', 'closed\\s+notice', 'notice\\s+for\\s+closure', 'cancellation\\s+notice',
  'provisionally\\s+selected', 'provisional\\s+select', 'selected\\s+candidates?',
  'selected\\s+list', 'selection\\s+list', 'final\\s+list', 'final\\s+panel',
  'admit\\s*card', 'hall\\s*ticket', 'call\\s*letter', 'e-?call', 'answer\\s*key',
  'response\\s*sheet', 'objection', 'redressal', 'result(?:s)?\\b', 'score\\s*card',
  'mark\\s*sheet', 'marks\\s+of', 'cut[\\s-]?off', 'merit\\s*list', 'waiting\\s*list',
  'wait\\s*list', 'final\\s+select(?:ion|ed)', 'shortlisted', 'not\\s+eligible',
  'rejected\\s+candidates?', 'ineligible\\s+candidates?', 'empanelled', 'panel\\s+of',
  'interview\\s+(?:order|schedule|letter|call|result|venue|date|list)', 'appointment\\s+(?:order|letter)',
  'joining\\s+(?:order|letter|instruction)', 'offer\\s+of\\s+appointment', 'skill\\s*test',
  'trade\\s*test', 'typing\\s*test', 'document\\s+verification', 'documents?\\s+to\\s+be\\s+submitted',
  'exam\\s+city', 'exam\\s+centre', 'exam\\s+center', 'information\\s+handout', 'handout\\s+for',
  'mock\\s*test', 'syllabus', 'previous\\s+year', 'question\\s+paper', 'sample\\s+paper',
  'cancelled', 'canceled', 'withdrawn', 'deferred', 'postponed', 'corrigendum', 'addendum',
  're-?evaluated', 're-?check', 'debarred', 'blacklisted', 'terminated', 'superannuation',
  // Non-job institutional / portal / policy / navigation noise
  'annual\\s+report', 'technology\\s+bulletin', 'bulletin', 'newsletter', 'rajbhasha',
  'investor', 'unclaimed\\s+amount', 'policy\\s+of\\s+claim', 'csr\\b',
  'authorised\\s+signatory', 'authorized\\s+signatory', 'flowchart',
  'employer\\s+registration', 'fee\\s+information', 'payment\\s+information',
  'frequently\\s+asked', '\\bfaq\\b', '\\brti\\b', 'tender', '\\be-?auction\\b',
  'privacy\\s+policy', 'terms\\s+of\\s+use', 'disclaimer', 'sitemap', 'copyright',
  'contact\\s+us', 'about\\s+us', 'login\\b', 'sign\\s*in', 'register\\s+now', 'forgot\\s+password',
  'grievance', 'vigilance', 'feedback', 'accessibility', 'gallery', 'press\\s+release',
  'holiday', 'sainik\\s+school', 'aissee', 'entrance\\s+exam', 'admission\\b', 'phd\\s+admission',
  'scholarship', 'archived', 'archive\\b', '\\bclosed\\b', 'has\\s+ended', 'expired',
  'vacancies\\s*&\\s*results\\s+updated', 'descriptive\\s+notification',
  '^\\s*(?:central\\s+recruitment|recruitment\\s+portal|direct\\s+recruitment|career(?:s)?|job\\s+opportunities|apply\\s+online|current\\s+openings|latest\\s+notifications|view\\s+all|read\\s+more)\\s*$',
  '^(?:eastern|western|northern|southern|north[-\\s]?eastern)\\s+region[-\\w\\s,]+recruitment\\s*$',
].join('|'), 'i');

const NON_ENGLISH_OR_COUNTER = /[\u0900-\u0DFF]|\b\d{5,}\s+\S{1,2}\b|^\d[\d,\s]+$/;
const CAPTCHA_SIGNALS = /captcha|cloudflare|turnstile|hcaptcha|recaptcha|verify you are human|access denied|attention required/i;

const MONTH_MAP = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

let syncInProgress = false;
let schedulerTimer = null;

function decodeHtmlEntities(str = '') {
  return String(str)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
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

function cleanNoticeTitle(raw) {
  let s = decodeHtmlEntities(raw);
  // Fix broken attribute-quote leakage like `(Law) ">Notice 6_ ...`
  if (s.includes('">')) {
    s = s.split('">').pop();
  }
  if (s.includes("'>")) {
    s = s.split("'>").pop();
  }
  return s
    .replace(/["'<>]+/g, ' ')
    .replace(/\b(?:target|rel|class|title|href)\s*=\s*\S+/gi, ' ')
    .replace(/\b(?:read\s+more|view\s+more|click\s+here|know\s+more|new\s*!|latest|more\s+details|download\s+pdf)\s*$/i, '')
    .replace(/_/g, ' ')
    .replace(/^[-•:|\s]+|[-•:|\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 190);
}

function resolveUrl(href, baseUrl) {
  try { return new URL(href, baseUrl).toString(); } catch { return baseUrl; }
}

function toValidIsoDate(y, m, d) {
  const year = Number(y);
  const month = Number(m);
  const day = Number(d);
  if (year < 2000 || year > 2035 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) return null;
  return dt.toISOString().slice(0, 10);
}

function extractDatesFromText(text) {
  const found = [];
  let m;
  // ISO YYYY-MM-DD
  const isoRegex = /\b(20\d{2})-(\d{2})-(\d{2})\b/g;
  while ((m = isoRegex.exec(text)) !== null) {
    const iso = toValidIsoDate(m[1], m[2], m[3]);
    if (iso) found.push({ iso, index: m.index, raw: m[0] });
  }
  // DD.MM.YYYY or DD/MM/YYYY or DD-MM-YYYY
  const numericRegex = /\b(\d{1,2})[./-](\d{1,2})[./-](20\d{2})\b/g;
  while ((m = numericRegex.exec(text)) !== null) {
    const iso = toValidIsoDate(m[3], m[2], m[1]);
    if (iso) found.push({ iso, index: m.index, raw: m[0] });
  }
  // 15 Dec 2026 | 15-Jan-2027 | 15th December, 2026
  const namedRegex = /\b(\d{1,2})(?:st|nd|rd|th)?[\s\-/]+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[,\s\-/]+(20\d{2})\b/gi;
  while ((m = namedRegex.exec(text)) !== null) {
    const iso = toValidIsoDate(m[3], MONTH_MAP[m[2].toLowerCase()], m[1]);
    if (iso) found.push({ iso, index: m.index, raw: m[0] });
  }
  return found.sort((a, b) => a.index - b.index);
}

function parseRealDeadline(text, today = getTodayIST()) {
  const cueRegex = /(?:last\s+date(?:\s+(?:to|for|of)\s+[a-z\s]{0,30})?|closing\s+(?:date|on)|closes?\s+on|end\s+date|extended\s+(?:till|up\s*to|until)|apply\s+(?:by|before|till|until|up\s*to)|receipt\s+of\s+applications?(?:\s+is|\s+up\s*to)?|submission\s+(?:up\s*to|till|before|last\s+date)|due\s+date|deadline|valid\s+(?:till|up\s*to|until)|walk[-\s]?in\s+(?:date|interview\s+on|on))[^\n;]{0,75}/gi;
  let match;
  while ((match = cueRegex.exec(text)) !== null) {
    const dates = extractDatesFromText(match[0]);
    if (dates.length > 0) return dates[dates.length - 1].iso;
  }
  // Smart 2-date range fallback (e.g. "05.12.2026 to 15.01.2027")
  const rangeRegex = /(20\d{2}-\d{2}-\d{2}|\d{1,2}[./-]\d{1,2}[./-]20\d{2}|\d{1,2}[\s\-](?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s\-]20\d{2})\s*(?:to|till|until|[-–])\s*(20\d{2}-\d{2}-\d{2}|\d{1,2}[./-]\d{1,2}[./-]20\d{2}|\d{1,2}[\s\-](?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s\-]20\d{2})/gi;
  while ((match = rangeRegex.exec(text)) !== null) {
    const endDates = extractDatesFromText(match[2]);
    if (endDates.length > 0) {
      const diff = diffDays(today, endDates[0].iso);
      if (diff >= -90 && diff <= 240) return endDates[0].iso;
    }
  }
  return null;
}

function parseStartDate(text) {
  const cueRegex = /(?:start(?:ing)?\s+date|opening\s+date|commenc(?:e|es|ing)\s+(?:from|on)|apply\s+from|from\s+date)[^\n;]{0,45}/gi;
  let match;
  while ((match = cueRegex.exec(text)) !== null) {
    const dates = extractDatesFromText(match[0]);
    if (dates.length > 0) return dates[0].iso;
  }
  return null;
}

function parseRealReleaseDate(text, fallbackDate = null, today = getTodayIST()) {
  const datedCue = /(?:dated?|released?\s+on|published\s+on|posted\s+on|notification\s+date|advt\.?\s+date)\s*[:.]?\s*([^\n;]{0,36})/i.exec(text);
  if (datedCue) {
    const dates = extractDatesFromText(datedCue[1]);
    if (dates.length > 0) return dates[0].iso;
  }
  // If row has a recent date <= today (within last 120 days), treat it as real published date
  const all = extractDatesFromText(text).filter((d) => {
    const age = diffDays(d.iso, today);
    return age >= 0 && age <= 120;
  });
  if (all.length > 0) return all[0].iso;
  return fallbackDate;
}

function parseHttpLastModified(headerVal) {
  if (!headerVal) return null;
  const dt = new Date(headerVal);
  if (Number.isNaN(dt.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(dt);
}

function parseAgeLimit(text) {
  const range = text.match(/\bage(?:\s+limit)?\s*[:\-]?\s*(\d{2})\s*(?:to|[-–])\s*(\d{2})\s*(?:years?|yrs?)/i);
  if (range) {
    const min = Number(range[1]);
    const max = Number(range[2]);
    if (min >= 16 && min <= 45 && max >= min && max <= 65) return { min, max };
  }
  const maxOnly = text.match(/\b(?:max(?:imum)?|upper)\s+age(?:\s+limit)?\s*[:\-]?\s*(\d{2})\s*(?:years?|yrs?)/i);
  if (maxOnly) {
    const max = Number(maxOnly[1]);
    if (max >= 20 && max <= 65) return { min: 18, max };
  }
  return { min: null, max: null };
}

function parseSalary(text) {
  const m = text.match(/(?:pay\s+(?:level|scale|matrix)|salary|stipend|remuneration|emoluments)\s*[:\-]?\s*([₹Rs.\s0-9,–-]{4,40}(?:\s*(?:per\s+month|\/month|p\.?m\.?|lpa|basic))?)/i);
  if (!m) return null;
  const cleaned = m[1].replace(/\s+/g, ' ').trim();
  return cleaned.length >= 4 ? cleaned : null;
}

function parseFee(text) {
  const m = text.match(/(?:application\s+fee|exam(?:ination)?\s+fee)\s*[:\-]?\s*([^.;\n]{3,90})/i);
  if (!m) return null;
  const val = m[1].replace(/\s+/g, ' ').trim();
  if (/nil|no\s+fee|free|exempt/i.test(val)) return { 'Application Fee': 'Nil / Exempted (check category terms)' };
  return { 'Application Fee': val };
}

function isValidActiveNotice(title, description = '', today = getTodayIST()) {
  const clean = cleanNoticeTitle(title);
  if (clean.length < 22 || clean.length > 220) return { ok: false, reason: 'length' };
  if (NON_ENGLISH_OR_COUNTER.test(clean)) return { ok: false, reason: 'non_english_or_counter' };

  const combined = `${clean} ${description || ''}`;
  if (REJECT_PATTERNS.test(clean)) return { ok: false, reason: 'rejected_pattern' };
  if (!ACTIVE_VACANCY_KEYWORDS.test(clean)) return { ok: false, reason: 'no_vacancy_keyword' };

  const deadline = parseRealDeadline(combined);
  if (deadline && diffDays(today, deadline) < 0) {
    return { ok: false, reason: 'expired_deadline', deadline };
  }

  const years = (clean.match(/\b(20\d{2})\b/g) || []).map(Number);
  const currentYear = Number(today.slice(0, 4));
  const currentMonth = Number(today.slice(5, 7));
  // Keep Dec/late-year notices whose title carries the previous year when closing date is open or during Jan–Feb
  const minAllowedYear = (deadline || currentMonth <= 2) ? currentYear - 1 : currentYear;
  if (years.length > 0 && Math.max(...years) < minAllowedYear) {
    return { ok: false, reason: 'old_year' };
  }

  const releaseDate = parseRealReleaseDate(combined, null);
  if (releaseDate && diffDays(releaseDate, today) > 60) {
    return { ok: false, reason: 'stale_notice_date', releaseDate };
  }

  return { ok: true, clean, deadline, releaseDate };
}

function inferQualifications(text) {
  const found = [];
  if (/\b(10th|matric|sslc|class\s*x)\b/i.test(text)) found.push('10th Pass');
  if (/\b(12th|10\+2|hsc|higher secondary|intermediate)\b/i.test(text)) found.push('12th Pass');
  if (/\b(iti|diploma|polytechnic|technician)\b/i.test(text)) found.push('ITI / Diploma');
  if (/\b(b\.?tech|b\.?e\.?|engineering|engineer|scientist|consultant.*(?:well|drill|tech|eng)|project\s+associate)\b/i.test(text)) found.push('B.Tech / B.E.');
  if (/\b(mbbs|nursing|b\.?sc\s*nursing|gnm|medical|doctor|pharmac|hospital)\b/i.test(text)) found.push('Medical / Nursing');
  if (/\b(llb|law|advocate|legal)\b/i.test(text)) found.push('Law (LLB)');
  if (/\b(m\.?sc|m\.?com|m\.?a\.?|mba|mca|post graduate|master|ph\.?d|jrf|research\s+fellow)\b/i.test(text)) found.push('Post Graduate');
  if (/\b(b\.?sc|science|chemist|geolog|physic)\b/i.test(text)) found.push('Science Graduate');
  if (/\b(commerce|b\.?com|ca\b|cfa\b|icwa|cma\b|finance|account)\b/i.test(text)) found.push('Commerce / Finance');
  if (/\b(graduate|degree|bachelor|probationary\s+officer|clerk|assistant|teacher|constable|sub[-\s]?inspector|young\s+professional)\b/i.test(text)) found.push('Any Graduate');
  return Array.from(new Set(found));
}

function parseVacancyCount(text) {
  const match = text.match(/\b(\d{1,3}(?:,\d{2,3})+|\d{1,5})\s*(?:posts?|vacanc(?:y|ies)|seats?|positions?)\b/i);
  if (!match) return null;
  const num = Number(match[1].replace(/,/g, ''));
  return Number.isFinite(num) && num > 0 && num < 500000 ? num : null;
}

function extractRowContext(html, matchIndex, matchLength) {
  const start = Math.max(0, matchIndex - 220);
  const end = Math.min(html.length, matchIndex + matchLength + 420);
  const slice = html.slice(start, end);
  // Keep only the nearest enclosing <tr>...</tr> or <li>...</li> if present
  const trBefore = slice.lastIndexOf('<tr', matchIndex - start);
  const trAfter = slice.indexOf('</tr>', matchIndex - start);
  const contextHtml = (trBefore !== -1 && trAfter !== -1) ? slice.slice(trBefore, trAfter + 5) : slice;
  return decodeHtmlEntities(contextHtml).slice(0, 650);
}

function parseRssItems(xml, source, today = getTodayIST()) {
  const items = [];
  const blockRegex = /<(?:item|entry)\b[^>]*>([\s\S]*?)<\/(?:item|entry)>/gi;
  let match;
  while ((match = blockRegex.exec(xml)) !== null) {
    const block = match[1];
    const titleMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const linkMatch = block.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i) || block.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
    const descMatch = block.match(/<(?:description|summary|content)[^>]*>([\s\S]*?)<\/(?:description|summary|content)>/i);
    const dateMatch = block.match(/<(?:pubDate|published|updated)[^>]*>([\s\S]*?)<\/(?:pubDate|published|updated)>/i);

    const rawTitle = decodeHtmlEntities(titleMatch ? titleMatch[1] : '');
    const rawLink = decodeHtmlEntities(linkMatch ? linkMatch[1] : source.portal_url);
    const description = decodeHtmlEntities(descMatch ? descMatch[1] : '');

    let pubDate = null;
    if (dateMatch) {
      const parsed = new Date(decodeHtmlEntities(dateMatch[1]));
      if (!Number.isNaN(parsed.getTime())) {
        pubDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(parsed);
        if (diffDays(pubDate, today) > 45) continue;
      }
    }

    const check = isValidActiveNotice(rawTitle, description, today);
    if (!check.ok) continue;

    items.push({
      title: check.clean,
      url: resolveUrl(rawLink, source.portal_url),
      description: description.slice(0, 600),
      context: `${rawTitle} ${description}`,
      notification_date: check.releaseDate || pubDate || today,
      application_start_date: parseStartDate(description),
      application_end_date: check.deadline || null,
    });
  }
  return items.slice(0, 12);
}

function parseHtmlNotices(html, source, today = getTodayIST()) {
  const items = [];
  const seen = new Set();
  // Strip scripts/styles BEFORE anchor parsing so JS templates never leak `">` fragments!
  const cleanedHtml = String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');

  // Match anchor tag properly, handling quoted attributes safely
  const linkRegex = /<a\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = linkRegex.exec(cleanedHtml)) !== null) {
    const attrs = match[1];
    const hrefMatch = attrs.match(/\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
    if (!hrefMatch) continue;
    const href = (hrefMatch[1] || hrefMatch[2] || hrefMatch[3] || '').trim();
    if (!href || href.startsWith('#') || /^(javascript:|mailto:|tel:)/i.test(href)) continue;

    const rowContext = extractRowContext(cleanedHtml, match.index, match[0].length);
    const innerText = match[2];
    const check = isValidActiveNotice(innerText, rowContext, today);
    if (!check.ok) continue;

    const fullUrl = resolveUrl(href, source.feed_url || source.portal_url);
    const key = check.clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    items.push({
      title: check.clean,
      url: fullUrl,
      context: rowContext,
      description: rowContext.length > check.clean.length + 12 ? rowContext : `Official notice published by ${source.name} (${source.short_name}).`,
      // NEVER falsely stamp today's crawl date as the published date when not listed!
      notification_date: check.releaseDate || parseRealReleaseDate(rowContext, null, today) || null,
      application_start_date: parseStartDate(rowContext),
      application_end_date: check.deadline || parseRealDeadline(rowContext, today) || null,
    });
    if (items.length >= 10) break;
  }
  return items;
}

// Polite detail-page + PDF text enrichment for real vacancies, dates, fees, age & qualifications
async function enrichItemFromDetailPage(item, source) {
  const today = getTodayIST();
  if (!item.url || item.url === source.feed_url || item.url === source.portal_url) return item;

  // Direct PDF link — extract real text using zero-dependency pdfText!
  if (/\.pdf(\?|$)/i.test(item.url)) {
    const { text, lastModified } = await fetchPdfText(item.url, config.FETCH_USER_AGENT);
    const enrichedEnd = item.application_end_date || (text ? parseRealDeadline(text, today) : null);
    const enrichedStart = item.application_start_date || (text ? parseStartDate(text) : null);
    const enrichedPub = item.notification_date || (text ? parseRealReleaseDate(text, null, today) : null) || parseHttpLastModified(lastModified);
    return {
      ...item,
      pdf_url: item.url,
      context: `${item.context || ''} ${text.slice(0, 6000)}`,
      notification_date: enrichedPub || null,
      application_start_date: enrichedStart || null,
      application_end_date: enrichedEnd || null,
      description: text ? text.slice(0, 500) : item.description,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(item.url, {
      headers: { 'User-Agent': config.FETCH_USER_AGENT, Accept: 'text/html,application/xhtml+xml;q=0.9' },
      signal: controller.signal,
    });
    if (!res.ok) return item;
    const ctype = (res.headers.get('content-type') || '').toLowerCase();
    const lastMod = parseHttpLastModified(res.headers.get('last-modified'));

    if (ctype.includes('application/pdf')) {
      const arr = await res.arrayBuffer();
      const { extractTextFromPdfBuffer } = require('./pdfText');
      const text = arr.byteLength <= 1500000 ? extractTextFromPdfBuffer(Buffer.from(arr)) : '';
      return {
        ...item,
        pdf_url: item.url,
        context: `${item.context || ''} ${text.slice(0, 6000)}`,
        notification_date: item.notification_date || (text ? parseRealReleaseDate(text, null, today) : null) || lastMod,
        application_start_date: item.application_start_date || (text ? parseStartDate(text) : null),
        application_end_date: item.application_end_date || (text ? parseRealDeadline(text, today) : null),
        description: text ? text.slice(0, 500) : item.description,
      };
    }
    if (!ctype.includes('text/html')) return item;

    const html = await res.text();
    if (CAPTCHA_SIGNALS.test(html.slice(0, 3000))) return item;
    const text = decodeHtmlEntities(html).slice(0, 12000);
    const pdfMatch = html.match(/href\s*=\s*["']([^"']+\.pdf(?:\?[^"']*)?)["']/i);
    const discoveredPdf = pdfMatch ? resolveUrl(pdfMatch[1], item.url) : null;

    let combined = `${item.context || ''} ${text.slice(0, 5000)}`;
    let end = item.application_end_date || parseRealDeadline(text, today);
    let start = item.application_start_date || parseStartDate(text);
    let pub = item.notification_date || parseRealReleaseDate(text, null, today) || lastMod;

    // If HTML page still lacks deadline/vacancies AND links to a PDF, peek inside that PDF!
    if (discoveredPdf && (!end || !parseVacancyCount(combined))) {
      const { text: pdfText, lastModified: pdfMod } = await fetchPdfText(discoveredPdf, config.FETCH_USER_AGENT);
      if (pdfText) {
        combined = `${combined} ${pdfText.slice(0, 5000)}`;
        end = end || parseRealDeadline(pdfText, today);
        start = start || parseStartDate(pdfText);
        pub = pub || parseRealReleaseDate(pdfText, null, today) || parseHttpLastModified(pdfMod);
      }
    }

    return {
      ...item,
      context: combined,
      pdf_url: discoveredPdf || item.pdf_url,
      notification_date: pub || null,
      application_start_date: start || null,
      application_end_date: end || null,
      description: text.slice(0, 480) || item.description,
    };
  } catch {
    return item;
  } finally {
    clearTimeout(timer);
  }
}

function buildLiveJobRecord(item, source) {
  const today = getTodayIST();
  const combined = `${item.title} ${item.context || ''} ${item.description || ''}`;
  const advtMatch = combined.match(/\b(?:advt|advertisement|notice|cen|crp)\.?\s*(?:no\.?)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9/:_\-]{2,26})/i);
  const advtNo = advtMatch ? advtMatch[1].toUpperCase() : `${source.short_name}-${(item.notification_date || today).replace(/-/g, '')}`;
  const dedupHash = makeHash(advtNo, item.title, source.name);
  const shortId = crypto.createHash('sha1').update(dedupHash).digest('hex').slice(0, 10);
  const isPdf = /\.pdf(\?|$)/i.test(item.url);
  const quals = inferQualifications(combined);
  const age = parseAgeLimit(combined);
  const salary = parseSalary(combined);
  const fee = parseFee(combined);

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
    qualification_levels: quals,
    qualification_summary: quals.length ? quals.join(', ') : 'Open notice for full educational criteria',
    eligibility_details: (item.description || `Official recruitment notice from ${source.name}.`).slice(0, 600),
    min_age: age.min,
    max_age: age.max,
    age_reference_date: null,
    age_relaxation: { Standard: 'Category age relaxations as per government norms (SC/ST +5 yrs, OBC +3 yrs, PwBD +10 yrs where applicable).' },
    salary_scale: salary || 'As per official pay scale in notice',
    notification_date: item.notification_date || null,
    application_start_date: item.application_start_date || null,
    application_end_date: item.application_end_date || null,
    fee_last_date: null,
    exam_date: null,
    fees: fee || { Note: 'Check category-wise fee on official notice' },
    selection_process: ['Refer to official notification stages'],
    exam_details: 'Details extracted automatically from the official recruitment portal. Confirm final schedule directly before submitting.',
    notification_pdf_url: item.pdf_url || (isPdf ? item.url : source.portal_url),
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
  const today = getTodayIST();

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
      db.prepare('UPDATE sources SET last_checked_at = ?, last_status = ?, last_message = ? WHERE id = ?').run(checkedAt, status, msg, source.id);
      return { id: source.id, name: source.short_name, status, added: 0, duplicates: 0, message: msg };
    }

    const body = await response.text();
    if (CAPTCHA_SIGNALS.test(body.slice(0, 4000)) && body.length < 25000) {
      const msg = 'Portal returned a CAPTCHA / anti-bot gate — visit portal manually.';
      db.prepare('UPDATE sources SET last_checked_at = ?, last_status = ?, last_message = ? WHERE id = ?').run(checkedAt, 'blocked_or_captcha', msg, source.id);
      return { id: source.id, name: source.short_name, status: 'blocked_or_captcha', added: 0, duplicates: 0, message: msg };
    }

    const parsed = source.feed_type === 'rss' || /<rss|<feed/i.test(body.slice(0, 500))
      ? parseRssItems(body, source, today)
      : parseHtmlNotices(body, source, today);

    // Enrich top 5 HTML notice links with real detail-page data (vacancies, deadlines, fees, age!)
    const enriched = [];
    for (let i = 0; i < parsed.length; i++) {
      if (i < 5) enriched.push(await enrichItemFromDetailPage(parsed[i], source));
      else enriched.push(parsed[i]);
    }

    let added = 0;
    let duplicates = 0;
    for (const item of enriched) {
      // Skip if detail page revealed an EXPIRED deadline!
      if (item.application_end_date && diffDays(today, item.application_end_date) < 0) continue;
      const job = buildLiveJobRecord(item, source);
      if (insertJob(db, job, { ignoreDuplicates: true })) added += 1;
      else duplicates += 1;
    }

    const msg = enriched.length
      ? `${enriched.length} active notice(s) found (${added} new, ${duplicates} tracked).`
      : 'Reachable — no active recruitment links matched strict filter.';

    db.prepare('UPDATE sources SET last_checked_at = ?, last_status = \'live\', last_message = ?, items_found_total = items_found_total + ? WHERE id = ?')
      .run(checkedAt, msg, added, source.id);
    return { id: source.id, name: source.short_name, status: 'live', added, duplicates, message: msg };
  } catch (err) {
    const isAbort = err && err.name === 'AbortError';
    const msg = isAbort
      ? `Timed out after ${config.SYNC_TIMEOUT_MS / 1000}s (common on overseas cloud IPs)`
      : `Unreachable (${err?.cause?.code || err?.code || err?.message || 'network error'})`;
    db.prepare('UPDATE sources SET last_checked_at = ?, last_status = \'unreachable\', last_message = ? WHERE id = ?').run(checkedAt, msg, source.id);
    return { id: source.id, name: source.short_name, status: 'unreachable', added: 0, duplicates: 0, message: msg };
  } finally {
    clearTimeout(timeout);
  }
}

async function runSync({ reason = 'manual', sourceIds = null } = {}) {
  if (syncInProgress) return { skipped: true, reason: 'A sync run is already in progress.' };

  syncInProgress = true;
  const db = getDb();
  const startedAt = new Date().toISOString();
  const runInfo = db.prepare('INSERT INTO sync_runs (started_at, reason, status) VALUES (?, ?, \'running\')').run(startedAt, reason);
  const runId = Number(runInfo.lastInsertRowid);

  try {
    let sources = getSources(db).filter((s) => s.enabled);
    if (Array.isArray(sourceIds) && sourceIds.length > 0) {
      const allowed = new Set(sourceIds);
      sources = sources.filter((s) => allowed.has(s.id));
    }

    const summary = [];
    for (let i = 0; i < sources.length; i += 6) {
      const batch = sources.slice(i, i + 6);
      summary.push(...await Promise.all(batch.map((src) => fetchSource(src, db))));
    }

    let caAdded = 0;
    if (!sourceIds) {
      try { caAdded = (await syncCurrentAffairs(db)).added || 0; } catch { /* non-fatal */ }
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
    `).run(finishedAt, status, summary.length, sourcesLive, sourcesUnreachable, newJobsAdded, duplicatesSkipped, JSON.stringify(summary), runId);

    return { run_id: runId, started_at: startedAt, finished_at: finishedAt, reason, status, sources_checked: summary.length, sources_live: sourcesLive, sources_unreachable: sourcesUnreachable, new_jobs_added: newJobsAdded, duplicates_skipped: duplicatesSkipped, current_affairs_added: caAdded, summary };
  } finally {
    syncInProgress = false;
  }
}

function getSyncState() {
  return {
    in_progress: syncInProgress,
    auto_sync_enabled: config.AUTO_SYNC_ENABLED,
    interval_hours: config.AUTO_SYNC_INTERVAL_HOURS,
    next_scheduled_hint: config.AUTO_SYNC_ENABLED ? `Every ${config.AUTO_SYNC_INTERVAL_HOURS} hours` : 'Disabled',
  };
}

function startScheduler() {
  if (!config.AUTO_SYNC_ENABLED || schedulerTimer) return;
  const intervalMs = config.AUTO_SYNC_INTERVAL_HOURS * 3600 * 1000;
  if (config.AUTO_SYNC_ON_START) setTimeout(() => { runSync({ reason: 'startup' }).catch(() => {}); }, 2500);
  schedulerTimer = setInterval(() => { runSync({ reason: 'scheduled' }).catch(() => {}); }, intervalMs);
  if (schedulerTimer.unref) schedulerTimer.unref();
}

function stopScheduler() {
  if (schedulerTimer) { clearInterval(schedulerTimer); schedulerTimer = null; }
}

module.exports = {
  runSync,
  getSyncState,
  startScheduler,
  stopScheduler,
  parseRssItems,
  parseHtmlNotices,
  isValidActiveNotice,
  parseRealDeadline,
  parseStartDate,
  parseAgeLimit,
  parseSalary,
  parseFee,
  cleanNoticeTitle,
};
