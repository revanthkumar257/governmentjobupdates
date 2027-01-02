'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SITE_URL = (process.env.SITE_URL || 'https://governmentjobupdates.vercel.app').replace(/\/$/, '');
const WHATSAPP_CHANNEL_URL = process.env.WHATSAPP_CHANNEL_URL || 'https://whatsapp.com/channel/0029VbEjDqlEquiUbxj8Cs3w';
const STATE_FILE = path.resolve(process.env.TELEGRAM_STATE_FILE || path.join(__dirname, '..', '.telegram-state.json'));
const MAX_JOBS_PER_RUN = Math.max(1, Math.min(10, Number(process.env.TELEGRAM_MAX_JOBS_PER_RUN || 5)));

function getTodayIST() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function escapeTelegramHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatDateReadable(iso) {
  if (!iso) return 'Check official notice';
  const [y, m, d] = String(iso).split('-').map(Number);
  if (!y || !m || !d) return String(iso);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function buildJobUrl(jobId) {
  return `${SITE_URL}/?job=${encodeURIComponent(jobId)}`;
}

function formatJobMessage(job) {
  const title = escapeTelegramHtml(job.title);
  const org = escapeTelegramHtml(job.organization || job.org_short || 'Official Board');
  const short = escapeTelegramHtml(job.org_short || 'GOV');
  const state = escapeTelegramHtml(job.state || 'All India');
  const category = escapeTelegramHtml(job.category || 'Government');
  const vac = job.vacancies ? Number(job.vacancies).toLocaleString('en-IN') : 'See official notice';
  const qual = escapeTelegramHtml(job.qualification_summary || 'See full details');
  const pubDate = job.notification_date ? formatDateReadable(job.notification_date) : 'Latest release';
  const lastDate = job.is_date_verified ? formatDateReadable(job.application_end_date) : 'Verify in official PDF';
  const link = buildJobUrl(job.id);

  const text = [
    `<b>NEW GOVT JOB ALERT</b>`,
    ``,
    `<b>${title}</b>`,
    `<b>Organization:</b> ${org} (${short})`,
    `<b>State:</b> ${state} | <b>Sector:</b> ${category}`,
    `<b>Vacancies:</b> ${vac}`,
    `<b>Qualification:</b> ${qual}`,
    `<b>Published:</b> ${pubDate}`,
    `<b>Last Date:</b> ${lastDate}`,
    ``,
    `Tap below to view full eligibility, official PDF &amp; Apply Now link.`,
  ].join('\n');

  const reply_markup = {
    inline_keyboard: [
      [{ text: 'View Details & Apply Now', url: link }],
      [{ text: 'Join WhatsApp Channel', url: WHATSAPP_CHANNEL_URL }],
    ],
  };

  return { text, parse_mode: 'HTML', disable_web_page_preview: false, reply_markup };
}

function formatCurrentAffairsMessage(items, today = getTodayIST()) {
  const picks = (items || []).slice(0, 5);
  const lines = [
    `<b>DAILY CURRENT AFFAIRS DIGEST — ${escapeTelegramHtml(formatDateReadable(today))}</b>`,
    `<i>India &amp; World updates for UPSC, SSC CGL, Banking, RRB &amp; State PSCs</i>`,
    ``,
  ];

  picks.forEach((a, idx) => {
    lines.push(`${idx + 1}. <b>[${escapeTelegramHtml(a.scope)} • ${escapeTelegramHtml(a.topic)}]</b> ${escapeTelegramHtml(a.title)}`);
  });

  lines.push(``);
  lines.push(`Read full summaries, exam tips &amp; revision notes on governmentjobupdates.`);

  const reply_markup = {
    inline_keyboard: [
      [{ text: 'Read Full Digest & Exam Tips', url: `${SITE_URL}/#/current-affairs` }],
      [{ text: 'Join WhatsApp Channel', url: WHATSAPP_CHANNEL_URL }],
    ],
  };

  return { text: lines.join('\n'), parse_mode: 'HTML', disable_web_page_preview: true, reply_markup };
}

function loadState(filePath = STATE_FILE) {
  try {
    if (!fs.existsSync(filePath)) return { posted_job_ids: [], last_ca_digest_date: null, initialized: false };
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return {
      posted_job_ids: Array.isArray(parsed.posted_job_ids) ? parsed.posted_job_ids : [],
      last_ca_digest_date: parsed.last_ca_digest_date || null,
      initialized: Boolean(parsed.initialized),
    };
  } catch {
    return { posted_job_ids: [], last_ca_digest_date: null, initialized: false };
  }
}

function saveState(state, filePath = STATE_FILE) {
  const trimmed = {
    posted_job_ids: Array.from(new Set(state.posted_job_ids)).slice(-500),
    last_ca_digest_date: state.last_ca_digest_date || null,
    initialized: true,
    updated_at: new Date().toISOString(),
  };
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(trimmed, null, 2), 'utf8');
}

async function sendTelegramMessage(token, chatId, payload, fetchImpl = fetch) {
  const endpoint = `https://api.telegram.org/bot${token}/sendMessage`;
  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, ...payload }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(`Telegram API error (${res.status}): ${data.description || 'unknown error'}`);
  }
  return data;
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return res.json();
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = (process.env.TELEGRAM_CHANNEL_ID || '').trim();

  if (!dryRun && (!token || !chatId)) {
    console.log('Telegram auto-post skipped: TELEGRAM_BOT_TOKEN or TELEGRAM_CHANNEL_ID secret is not set yet.');
    return;
  }

  const today = getTodayIST();
  const prevState = loadState();
  const postedSet = new Set(prevState.posted_job_ids);

  const localSnapPath = path.join(__dirname, '..', 'dist', 'data', 'snapshot.json');
  const snapshot = dryRun && fs.existsSync(localSnapPath)
    ? JSON.parse(fs.readFileSync(localSnapPath, 'utf8'))
    : await fetchJson(`${SITE_URL}/data/snapshot.json?t=${Date.now()}`);

  const jobs = (snapshot.jobs || []).filter((j) => j.is_open !== false);
  const newJobs = jobs.filter((j) => !postedSet.has(j.id));

  // Prioritize verified future closing dates, then newest notifications
  newJobs.sort((a, b) =>
    ((a.is_date_verified ? 0 : 1) - (b.is_date_verified ? 0 : 1)) ||
    String(b.notification_date || '').localeCompare(String(a.notification_date || ''))
  );

  // On very first run, only post top 3 fresh jobs (mark rest as seen to prevent flooding a new channel!)
  const maxThisRun = prevState.initialized ? MAX_JOBS_PER_RUN : 3;
  const jobsToPost = newJobs.slice(0, maxThisRun);

  let jobsSent = 0;
  for (const job of jobsToPost) {
    const payload = formatJobMessage(job);
    if (dryRun) {
      console.log('\n--- DRY RUN JOB POST ---\n' + payload.text + '\n' + JSON.stringify(payload.reply_markup));
    } else {
      await sendTelegramMessage(token, chatId, payload);
      await new Promise((r) => setTimeout(r, 1200)); // polite spacing
    }
    postedSet.add(job.id);
    jobsSent += 1;
  }

  if (!prevState.initialized) {
    for (const j of jobs) postedSet.add(j.id);
  }

  let caSent = false;
  if (prevState.last_ca_digest_date !== today) {
    let caItems = snapshot.current_affairs?.items || [];
    if (!dryRun) {
      try {
        const liveCa = await fetchJson(`${SITE_URL}/api/current-affairs?days=2`);
        if (Array.isArray(liveCa.items) && liveCa.items.length) caItems = liveCa.items;
      } catch {
        // Fallback to snapshot CA items
      }
    }
    if (caItems.length) {
      const caPayload = formatCurrentAffairsMessage(caItems, today);
      if (dryRun) {
        console.log('\n--- DRY RUN CURRENT AFFAIRS DIGEST ---\n' + caPayload.text + '\n' + JSON.stringify(caPayload.reply_markup));
      } else {
        await sendTelegramMessage(token, chatId, caPayload);
      }
      caSent = true;
    }
  }

  if (!dryRun) {
    saveState({
      posted_job_ids: Array.from(postedSet),
      last_ca_digest_date: caSent ? today : prevState.last_ca_digest_date,
    });
  }

  console.log(`Telegram sync done (${dryRun ? 'dry-run' : 'live'}): ${jobsSent} job alert(s), CA digest: ${caSent ? 'sent' : 'skipped'}.`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = {
  escapeTelegramHtml,
  buildJobUrl,
  formatJobMessage,
  formatCurrentAffairsMessage,
  loadState,
  saveState,
};
