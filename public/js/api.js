import { evaluateClientEligibility } from './ui.js';

let staticSnapshotPromise = null;
let modePromise = null;
const RENDER_BACKEND_URL = 'https://governmentjobupdates.onrender.com';

async function detectMode() {
  if (!modePromise) {
    modePromise = (async () => {
      try {
        const res = await fetch('/api/health', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          if (data && data.status === 'ok') return 'live_api';
        }
      } catch {
        // Hybrid live mode on Vercel (live serverless news + auto-refreshed snapshot)
      }
      return 'vercel_live';
    })();
  }
  return modePromise;
}

async function fetchJsonWithTimeout(url, timeoutMs = 8000, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, cache: 'no-store', ...options });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function getSnapshot({ fresh = false } = {}) {
  if (fresh) staticSnapshotPromise = null;
  if (!staticSnapshotPromise) {
    const bust = fresh ? `?t=${Date.now()}` : '';
    staticSnapshotPromise = fetch(`./data/snapshot.json${bust}`, { cache: 'no-store' }).then((r) => {
      if (!r.ok) throw new Error('Unable to load job snapshot data.');
      return r.json();
    });
  }
  return staticSnapshotPromise;
}

async function request(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function toQuery(params = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '' && v !== 'all') qs.set(k, v);
  }
  const s = qs.toString();
  return s ? `?${s}` : '';
}

function filterJobsLocally(jobs, params = {}, today) {
  let list = jobs.slice();
  if (params.q) {
    const q = String(params.q).trim().toLowerCase();
    list = list.filter((j) =>
      `${j.title} ${j.organization} ${j.org_short} ${j.advt_no} ${j.department} ${j.category} ${j.state} ${j.qualification_summary} ${(j.tags || []).join(' ')}`
        .toLowerCase()
        .includes(q)
    );
  }
  if (params.qualification && params.qualification !== 'all') {
    list = list.filter((j) => (j.qualification_levels || []).includes(params.qualification));
  }
  if (params.category && params.category !== 'all') {
    list = list.filter((j) => j.category === params.category);
  }
  if (params.department && params.department !== 'all') {
    list = list.filter((j) => j.department === params.department);
  }
  if (params.state && params.state !== 'all') {
    list = list.filter((j) => j.state === params.state || j.state === 'All India');
  }
  if (params.organization && params.organization !== 'all') {
    list = list.filter((j) => j.org_short === params.organization || j.organization === params.organization);
  }
  if (params.origin && params.origin !== 'all') {
    list = list.filter((j) => j.data_origin === params.origin);
  }
  if (params.date) list = list.filter((j) => j.notification_date === params.date);
  if (params.dateFrom) list = list.filter((j) => j.notification_date >= params.dateFrom);
  if (params.deadline) {
    if (params.deadline === 'today') list = list.filter((j) => j.is_open && j.days_to_deadline === 0);
    else if (params.deadline === '3days') list = list.filter((j) => j.is_open && j.days_to_deadline <= 3);
    else if (params.deadline === '7days') list = list.filter((j) => j.is_open && j.days_to_deadline <= 7);
    else if (params.deadline === '30days') list = list.filter((j) => j.is_open && j.days_to_deadline <= 30);
    else if (params.deadline === 'open') list = list.filter((j) => j.is_open);
    else if (params.deadline === 'closed') list = list.filter((j) => !j.is_open);
  }

  const sort = params.sort || 'newest';
  if (sort === 'deadline') list.sort((a, b) => ((a.is_date_verified ? 0 : 1) - (b.is_date_verified ? 0 : 1)) || String(a.application_end_date || '9999').localeCompare(String(b.application_end_date || '9999')));
  else if (sort === 'vacancies') list.sort((a, b) => (b.vacancies || 0) - (a.vacancies || 0));
  else if (sort === 'org') list.sort((a, b) => a.organization.localeCompare(b.organization));
  else list.sort((a, b) => String(b.notification_date || '').localeCompare(String(a.notification_date || '')) || (b.vacancies || 0) - (a.vacancies || 0));

  const total = list.length;
  if (params.limit) {
    const off = Number(params.offset) || 0;
    list = list.slice(off, off + Number(params.limit));
  }
  return { total, items: list, today };
}

function formatJobDeadline(j) {
  if (!j.is_date_verified || j.days_to_deadline === null || j.days_to_deadline === undefined) return 'See official PDF';
  if (!j.is_open) return 'Closed';
  if (j.days_to_deadline === 0) return 'Closes today';
  return `${j.days_to_deadline}d left`;
}

function localAssistantReply(snapshot, { message = '', profile = {}, jobId = null }) {
  const lower = String(message || '').toLowerCase().trim();
  const merged = { ...profile };
  const ageMatch = message.match(/(?:\bi\s*am\s+|\bi'?m\s+|\bage\s*(?:is|:)?\s*)(\d{2})\b/i);
  if (ageMatch) merged.age = Number(ageMatch[1]);
  if (/\bsc\b/i.test(message) && !/\bb\.?\s*sc\b/i.test(message)) merged.category = 'SC';
  else if (/\bst\b/i.test(message)) merged.category = 'ST';
  else if (/\b(obc|bc)\b/i.test(message)) merged.category = 'OBC';
  if (/\b(b\.?\s*tech|b\.?\s*e\.?|engineering)\b/i.test(message)) merged.qualification = 'B.Tech / B.E.';
  else if (/\b10th|matric|sslc\b/i.test(message)) merged.qualification = '10th Pass';
  else if (/\b12th|10\+2|inter\b/i.test(message)) merged.qualification = '12th Pass';
  else if (/\bgraduate|degree\b/i.test(message)) merged.qualification = 'Any Graduate';

  const jobs = snapshot.jobs || [];
  const sources = snapshot.sources || [];
  const stopWords = new Set([
    'the', 'for', 'and', 'with', 'show', 'jobs', 'job', 'what', 'which', 'are', 'that', 'this',
    'from', 'govt', 'government', 'recent', 'latest', 'new', 'open', 'opening', 'openings',
    'vacancies', 'vacancy', 'notifications', 'notification', 'recruitment', 'tell', 'about',
    'find', 'list', 'give', 'please', 'any', 'have', 'has', 'current', 'active', 'today',
  ]);
  const tokens = lower
    .split(/[^a-z0-9.+]+/)
    .filter((t) => t.length >= 2 && !stopWords.has(t));

  const wantsToday = /\b(today|released today|new today)\b/.test(lower);
  const wantsClosing = /\b(closing|deadline|last date|urgent|this week)\b/.test(lower);
  const wantsRailway = /\b(railway|railways|rrc|rrb|ser|scr|dfccil|loco|ntpc|alp|apprentice)\b/.test(lower);
  const wantsPsu = /\b(psu|ongc|ntpc|isro|hal|drdo|bhel|iocl|gail|sail|pgcil|bel|cil|barc)\b/.test(lower);
  const wantsBank = /\b(bank|banking|sbi|ibps|rbi|nabard|sebi|sidbi|lic)\b/.test(lower);
  const wantsDefence = /\b(defence|defense|army|navy|air\s*force|afcat|police|bsf|crpf|cisf|itbp)\b/.test(lower);
  const isSpecificQuery = tokens.length > 0 && !wantsToday && !wantsClosing;

  let picks = [];
  let lines = [];

  if (jobId) {
    const found = jobs.find((j) => j.id === jobId);
    picks = found ? [{ ...found, evaluation: evaluateClientEligibility(found, merged) }] : [];
    if (picks[0]) {
      const p = picks[0];
      lines = [
        `**${p.title}** — *${p.organization}*`,
        `- **Vacancies:** ${p.vacancies ? p.vacancies.toLocaleString('en-IN') : 'See official PDF'} | **Last Date:** ${p.is_date_verified ? p.application_end_date : 'Verify in official PDF'}`,
        `- **Qualification:** ${p.qualification_summary || 'See official PDF'}`,
        `- **Age Limit:** ${p.min_age ?? '—'}–${p.max_age ?? '—'} yrs (+ applicable category relaxation)`,
        `- **Selection:** ${(p.selection_process || []).join(' → ') || 'See official PDF'}`,
      ];
    } else {
      lines = ['Could not find that notification in the current snapshot.'];
    }
  } else {
    const scored = jobs.map((j) => {
      const hay = `${j.title} ${j.org_short} ${j.organization} ${j.category} ${j.department || ''} ${j.state} ${j.qualification_summary}`.toLowerCase();
      let matchScore = 0;
      let tokenHits = 0;
      for (const t of tokens) {
        if (hay.includes(t)) {
          matchScore += j.org_short.toLowerCase() === t ? 30 : 12;
          tokenHits += 1;
        }
      }
      const phrase = tokens.join(' ');
      if (tokens.length >= 2 && hay.includes(phrase)) matchScore += 60;
      if (wantsRailway && j.category === 'Railways') matchScore += 20;
      if (wantsPsu && j.category === 'PSUs & Engineering') matchScore += 20;
      if (wantsBank && j.category === 'Banking') matchScore += 20;
      if (wantsDefence && j.category === 'Defence & Police') matchScore += 20;
      if (wantsToday && j.is_new_today) matchScore += 25;
      if (wantsClosing && j.is_closing_soon && j.is_date_verified) matchScore += 25;
      const ev = evaluateClientEligibility(j, merged);
      return { ...j, evaluation: ev, _matchScore: matchScore, _tokenHits: tokenHits };
    });

    const strongMatches = isSpecificQuery
      ? scored.filter((j) => (tokens.length >= 2 ? j._tokenHits >= 2 || j._matchScore >= 40 : j._tokenHits >= 1))
      : scored;

    if (wantsClosing) {
      picks = scored.filter((j) => j.is_date_verified && j.is_open).sort((a, b) => a.days_to_deadline - b.days_to_deadline).slice(0, 6);
    } else if (wantsToday) {
      picks = scored.filter((j) => j.is_new_today).slice(0, 6);
      if (!picks.length) picks = scored.filter((j) => j.is_open).slice(0, 6);
    } else {
      picks = strongMatches.sort((a, b) => b._matchScore - a._matchScore || (b.is_date_verified ? 1 : 0) - (a.is_date_verified ? 1 : 0)).slice(0, 6);
    }

    if (isSpecificQuery && picks.length === 0) {
      // Honest answer: never return unrelated jobs pretending they match!
      const matchingSources = sources.filter((s) => {
        const sHay = `${s.name} ${s.short_name} ${s.category} ${s.state} ${s.portal_url}`.toLowerCase();
        if (tokens.length >= 2 && sHay.includes(tokens.join(' '))) return true;
        return tokens.filter((t) => sHay.includes(t)).length >= Math.min(2, tokens.length);
      }).slice(0, 4);

      const sectorMatches = wantsRailway
        ? jobs.filter((j) => j.category === 'Railways').slice(0, 3)
        : wantsPsu
          ? jobs.filter((j) => j.category === 'PSUs & Engineering').slice(0, 3)
          : wantsBank
            ? jobs.filter((j) => j.category === 'Banking').slice(0, 3)
            : wantsDefence
              ? jobs.filter((j) => j.category === 'Defence & Police').slice(0, 3)
              : [];

      lines = [
        `No active vacancy matching **"${message.trim()}"** is currently indexed in today's snapshot (${snapshot.today_ist}).`,
        '',
        'Some official portals publish new PDFs between 3-hour syncs or restrict automated cloud checks. Please verify directly on the official portal(s) below:',
      ];
      if (matchingSources.length) {
        lines.push('');
        for (const s of matchingSources) {
          lines.push(`- **${s.short_name} — ${s.name}:** ${s.portal_url}`);
        }
      }
      if (sectorMatches.length) {
        lines.push('', `Other **${sectorMatches[0].category}** notices currently indexed:`);
        picks = sectorMatches.map((j) => ({ ...j, evaluation: evaluateClientEligibility(j, merged) }));
        for (const j of picks) {
          lines.push(`- **${j.org_short}: ${j.title}** (${j.vacancies ? j.vacancies.toLocaleString('en-IN') + ' posts' : 'See PDF'}, ${formatJobDeadline(j)})`);
        }
      }
    } else {
      lines = [
        `Here are **${picks.length} matching government vacancies** from today's snapshot (${snapshot.today_ist}):`,
        '',
        ...picks.map((j) => `- **${j.org_short}: ${j.title}** (${j.vacancies ? j.vacancies.toLocaleString('en-IN') + ' posts' : 'See PDF'}, ${formatJobDeadline(j)})`),
        '',
        'Click any card below for full eligibility details, official PDF, and direct **Apply Now** link.',
      ];
    }
  }

  return {
    engine: 'client_rag',
    model: 'Smart Eligibility Engine (Live)',
    detected_profile: merged,
    reply: lines.join('\n'),
    jobs: picks,
  };
}

function filterCaLocally(ca, params = {}) {
  let items = (ca.items || []).slice();
  if (params.exam && params.exam !== 'all') items = items.filter((a) => (a.exam_tags || []).includes(params.exam));
  if (params.topic && params.topic !== 'all') items = items.filter((a) => a.topic === params.topic);
  if (params.scope && params.scope !== 'all') items = items.filter((a) => a.scope === params.scope);
  if (params.q) {
    const q = params.q.toLowerCase();
    items = items.filter((a) => `${a.title} ${a.summary} ${a.topic} ${a.source_name}`.toLowerCase().includes(q));
  }
  return { ...ca, total: items.length, items };
}

export const api = {
  getMode: () => detectMode(),
  getDashboard: async () => (await detectMode()) === 'live_api' ? request('/api/dashboard') : (await getSnapshot()).dashboard,
  getStates: async () => (await detectMode()) === 'live_api' ? request('/api/states') : { states: (await getSnapshot()).states },
  getFacets: async () => (await detectMode()) === 'live_api' ? request('/api/jobs/facets') : (await getSnapshot()).facets,
  getCurrentAffairs: async (params = {}, { fresh = false } = {}) => {
    const mode = await detectMode();
    if (mode === 'live_api') return request(`/api/current-affairs${toQuery(params)}`);

    // Hybrid Vercel Live Mode: hit live serverless RSS endpoint directly (refreshes every 5 min)
    try {
      const liveParams = fresh ? { ...params, fresh: 1 } : params;
      const data = await fetchJsonWithTimeout(`/api/current-affairs${toQuery(liveParams)}`, 9500);
      if (data && Array.isArray(data.items)) return data;
    } catch {
      // Fall back silently to latest snapshot if serverless endpoint is unavailable
    }

    const snap = await getSnapshot({ fresh });
    const ca = snap.current_affairs || { items: [], topic_counts: {}, exam_counts: {}, reading_minutes: 0, total: 0, today: snap.today_ist };
    return { ...filterCaLocally(ca, params), live: false, fetched_at: snap.generated_at };
  },
  syncCurrentAffairs: async () => {
    if ((await detectMode()) === 'live_api') return request('/api/current-affairs/sync', { method: 'POST' });

    // Force a real-time RSS fetch on Vercel right now
    try {
      const data = await fetchJsonWithTimeout('/api/current-affairs?fresh=1', 10000);
      if (data && data.live) {
        return {
          live_refreshed: true,
          feeds_live: data.feeds_live,
          feeds_checked: data.feeds_checked,
          total: data.total,
          today_count: data.today_count,
          fetched_at: data.fetched_at,
        };
      }
    } catch {
      // Fallback to cache-busted snapshot reload
    }

    const snap = await getSnapshot({ fresh: true });
    return {
      static_refreshed: true,
      total: snap.current_affairs?.total || 0,
      generated_ist: snap.generated_ist,
    };
  },
  getJobs: async (params = {}) => {
    if ((await detectMode()) === 'live_api') return request(`/api/jobs${toQuery(params)}`);
    const snap = await getSnapshot();
    return filterJobsLocally(snap.jobs, params, snap.today_ist);
  },
  getJobsByDate: async (params = {}) => {
    if ((await detectMode()) === 'live_api') return request(`/api/jobs/by-date${toQuery(params)}`);
    const snap = await getSnapshot();
    const filtered = filterJobsLocally(snap.jobs, { ...params, sort: 'newest' }, snap.today_ist).items;
    const map = new Map();
    const undated = [];
    for (const j of filtered) {
      if (!j.notification_date) {
        undated.push(j);
        continue;
      }
      if (!map.has(j.notification_date)) {
        map.set(j.notification_date, {
          date: j.notification_date,
          label: j.notification_date === snap.today_ist ? 'Today' : j.notification_date,
          count: 0, vacancies: 0, jobs: [],
        });
      }
      const g = map.get(j.notification_date);
      g.count += 1;
      g.vacancies += j.vacancies || 0;
      g.jobs.push(j);
    }
    const groups = Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date));
    if (undated.length) {
      groups.push({
        date: 'undated',
        label: 'Active Notices (Date Not Listed on Page)',
        count: undated.length,
        vacancies: undated.reduce((a, j) => a + (j.vacancies || 0), 0),
        jobs: undated,
      });
    }
    return { today: snap.today_ist, total_jobs: filtered.length, groups };
  },
  getJobById: async (id) => {
    if ((await detectMode()) === 'live_api') return request(`/api/jobs/${encodeURIComponent(id)}`);
    const found = (await getSnapshot()).jobs.find((j) => j.id === id);
    if (!found) throw new Error('Job notification not found');
    return found;
  },
  askAssistant: async (payload) => {
    if ((await detectMode()) === 'live_api') return request('/api/assistant', { method: 'POST', body: JSON.stringify(payload) });
    return localAssistantReply(await getSnapshot(), payload);
  },
  getSources: async () => {
    if ((await detectMode()) === 'live_api') return request('/api/sources');
    const snap = await getSnapshot();
    return { sources: snap.sources, sync: snap.dashboard.sync, runs: snap.runs };
  },
  addSource: async (payload) => {
    if ((await detectMode()) === 'live_api') return request('/api/sources', { method: 'POST', body: JSON.stringify(payload) });
    throw new Error('Adding custom sources is available when running locally or on the live backend.');
  },
  toggleSource: async (id, enabled) => {
    if ((await detectMode()) === 'live_api') return request(`/api/sources/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ enabled }) });
    throw new Error('Toggling sources is available when running locally or on the live backend.');
  },
  triggerSync: async (sourceIds = null) => {
    if ((await detectMode()) === 'live_api') return request('/api/sync', { method: 'POST', body: JSON.stringify(sourceIds ? { sourceIds } : {}) });

    // Refresh snapshot + live RSS Current Affairs in parallel; check Render quickly if awake
    const [snap, caLive, renderHealth] = await Promise.all([
      getSnapshot({ fresh: true }),
      fetchJsonWithTimeout('/api/current-affairs?fresh=1', 9000).catch(() => null),
      fetchJsonWithTimeout(`${RENDER_BACKEND_URL}/api/dashboard`, 2500).catch(() => null),
    ]);

    return {
      static_refreshed: true,
      live_ca_refreshed: Boolean(caLive && caLive.live),
      ca_live_feeds: caLive?.feeds_live ?? 0,
      ca_total: caLive?.total ?? snap.current_affairs?.total ?? 0,
      ca_today_count: caLive?.today_count ?? snap.dashboard?.metrics?.ca_today ?? 0,
      sources_checked: renderHealth?.metrics?.sources_total ?? snap.dashboard?.metrics?.sources_total ?? 124,
      sources_live: renderHealth?.metrics?.sources_live ?? snap.dashboard?.metrics?.sources_live ?? 0,
      active_notices: renderHealth?.metrics?.active_notices ?? snap.dashboard?.metrics?.active_notices ?? 0,
      render_live: Boolean(renderHealth && renderHealth.metrics),
      generated_ist: snap.generated_ist,
    };
  },
};
