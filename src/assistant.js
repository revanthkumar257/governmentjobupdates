'use strict';

const { config, getTodayIST } = require('./config');
const { queryJobs, getJobById } = require('./db');
const { evaluateEligibility } = require('./eligibility');

function extractProfileFromMessage(message, baseProfile = {}) {
  const text = String(message || '');
  const merged = { ...baseProfile };

  const ageMatch = text.match(/(?:\bi\s*am\s+|\bi'?m\s+|\bage\s*(?:is|:)?\s*)(\d{2})\b/i)
    || text.match(/\b(\d{2})\s*(?:years?|yrs?)\s*(?:old)?\b/i);
  if (ageMatch) {
    const parsed = Number(ageMatch[1]);
    if (parsed >= 16 && parsed <= 65) merged.age = parsed;
  }

  if (/\b(sc)\b/i.test(text) && !/\bb\.?\s*sc\b/i.test(text)) merged.category = 'SC';
  else if (/\b(st)\b/i.test(text)) merged.category = 'ST';
  else if (/\b(obc|bc)\b/i.test(text)) merged.category = 'OBC';
  else if (/\b(ews)\b/i.test(text)) merged.category = 'EWS';
  else if (/\b(general|unreserved|\bur\b|\boc\b)\b/i.test(text)) merged.category = 'General';

  if (/\b(pwbd|pwd|disabled)\b/i.test(text)) merged.pwbd = true;

  if (/\b(b\.?\s*tech|b\.?\s*e\.?|engineering)\b/i.test(text)) merged.qualification = 'B.Tech / B.E.';
  else if (/\b(mbbs|nursing|gnm|medical|doctor)\b/i.test(text)) merged.qualification = 'Medical / Nursing';
  else if (/\b(llb|law|clat)\b/i.test(text)) merged.qualification = 'Law (LLB)';
  else if (/\b(b\.?\s*com|commerce|finance|\bca\b)\b/i.test(text)) merged.qualification = 'Commerce / Finance';
  else if (/\b(b\.?\s*sc|science graduate)\b/i.test(text)) merged.qualification = 'Science Graduate';
  else if (/\b(m\.?\s*sc|m\.?\s*tech|mba|mca|m\.?\s*com|post\s*graduate|master'?s?)\b/i.test(text)) merged.qualification = 'Post Graduate';
  else if (/\b(iti|diploma|polytechnic)\b/i.test(text)) merged.qualification = 'ITI / Diploma';
  else if (/\b(10th|matric|sslc)\b/i.test(text)) merged.qualification = '10th Pass';
  else if (/\b(12th|10\+2|hsc|intermediate)\b/i.test(text)) merged.qualification = '12th Pass';
  else if (/\b(graduate|degree|bachelor)\b/i.test(text)) merged.qualification = 'Any Graduate';

  const states = [
    'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Delhi', 'Goa', 'Gujarat',
    'Haryana', 'Himachal Pradesh', 'Jammu & Kashmir', 'Jharkhand', 'Karnataka',
    'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram',
    'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu',
    'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
  ];
  if (/\b(appsc|andhra)\b/i.test(text)) merged.state = 'Andhra Pradesh';
  else if (/\b(tgpsc|tspsc|telangana)\b/i.test(text)) merged.state = 'Telangana';
  else {
    for (const st of states) {
      if (text.toLowerCase().includes(st.toLowerCase())) {
        merged.state = st;
        break;
      }
    }
  }
  return merged;
}

function scoreJobRelevance(job, messageLower, profile) {
  let score = 0;
  const hay = `${job.title} ${job.organization} ${job.org_short} ${job.department} ${job.category} ${job.state} ${job.qualification_summary} ${job.eligibility_details} ${(job.tags || []).join(' ')}`.toLowerCase();

  const tokens = messageLower
    .replace(/[^a-z0-9.+ ]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !['the', 'for', 'and', 'with', 'what', 'which', 'jobs', 'job', 'govt', 'government', 'tell', 'about', 'can', 'apply', 'show', 'list', 'me', 'my', 'am', 'is', 'are', 'in', 'of', 'to', 'how', 'please', 'find', 'give', 'explain'].includes(t));

  for (const tok of tokens) {
    if (hay.includes(tok)) score += 6;
    if (job.org_short.toLowerCase() === tok) score += 22;
    if (job.title.toLowerCase().includes(tok)) score += 10;
  }

  if (/\btoday|latest|new|recent\b/.test(messageLower) && job.is_new_today) score += 25;
  if (/\bclosing|deadline|last date|urgent|soon|this week\b/.test(messageLower) && job.is_closing_soon) score += 25;
  if (/\bpsu|maharatna|navratna|ongc|ntpc|hal|iocl|drdo|isro|sail|bhel|gail|pgcil|barc|bel|cil|npcil\b/.test(messageLower)) {
    if (job.category === 'PSUs & Engineering') score += 35;
    else score -= 30;
  }
  if (/\bno gate|without gate\b/.test(messageLower) && /not mandatory|no gate/i.test(hay)) score += 30;
  if (/\bno fee|zero fee|free\b/.test(messageLower) && /nil|no fee|zero fee/i.test(JSON.stringify(job.fees))) score += 22;
  if (/\bno interview\b/.test(messageLower) && /no interview/i.test(hay)) score += 24;

  const evalResult = evaluateEligibility(job, profile);
  if (evalResult.status === 'eligible') score += 20;
  else if (evalResult.status === 'check') score += 10;
  else if (evalResult.status === 'ineligible' && /\b(qualify|eligible|match|for me)\b/.test(messageLower)) score -= 35;

  if (job.is_open) score += 5;
  else score -= 45;

  return { score, evaluation: evalResult };
}

function buildLocalAssistantReply({ message, focusedJob, matchedJobs, profile, today }) {
  const lower = message.toLowerCase();

  if (focusedJob) {
    const evalRes = evaluateEligibility(focusedJob, profile);
    const lines = [`**${focusedJob.title}** — *${focusedJob.organization}* (\`${focusedJob.advt_no}\`)`, ''];

    if (/\bfee|cost|charge|pay\b/.test(lower)) {
      lines.push('**Application Fees:**');
      for (const [k, v] of Object.entries(focusedJob.fees || {})) lines.push(`- **${k}:** ${v}`);
    } else if (/\bage|relax|old|limit\b/.test(lower)) {
      lines.push(`**Age Limit:** ${focusedJob.min_age ?? 'N/A'}–${focusedJob.max_age ?? 'N/A'} years`);
      lines.push('**Age Relaxation:**');
      for (const [k, v] of Object.entries(focusedJob.age_relaxation || {})) lines.push(`- **${k}:** ${v}`);
    } else if (/\bselection|exam|pattern|syllabus|stage|interview\b/.test(lower)) {
      lines.push(`**Selection Process:** ${focusedJob.selection_process.join(' → ')}`);
      lines.push(`**Exam Details:** ${focusedJob.exam_details}`);
    } else if (/\bdate|deadline|last|when|start\b/.test(lower)) {
      lines.push(`- **Released:** ${focusedJob.notification_date}`);
      lines.push(`- **Apply Window:** ${focusedJob.application_start_date} to **${focusedJob.application_end_date}** (${focusedJob.is_open ? `${focusedJob.days_to_deadline}d remaining` : 'Closed'})`);
      if (focusedJob.exam_date) lines.push(`- **Tentative Exam Date:** ${focusedJob.exam_date}`);
    } else {
      lines.push(`- **Vacancies:** ${focusedJob.vacancies ? focusedJob.vacancies.toLocaleString('en-IN') : 'See PDF'} (${focusedJob.state})`);
      lines.push(`- **Qualification:** ${focusedJob.qualification_summary}`);
      lines.push(`- **Age Limit:** ${focusedJob.min_age}–${focusedJob.max_age} yrs (+ applicable relaxation)`);
      lines.push(`- **Apply Window:** ${focusedJob.application_start_date} → **${focusedJob.application_end_date}**`);
      lines.push(`- **Salary:** ${focusedJob.salary_scale || 'See PDF'}`);
      lines.push(`- **Selection:** ${focusedJob.selection_process.join(' → ')}`);
    }

    if (evalRes.status !== 'unknown') {
      const icon = evalRes.status === 'eligible' ? '✅' : evalRes.status === 'check' ? '⚠️' : '❌';
      lines.push('', `**Your Eligibility Verdict:** ${icon} **${evalRes.label}**`);
      for (const r of evalRes.reasons) lines.push(`- ${r.ok === true ? '✓' : r.ok === 'warn' ? '!' : '✗'} ${r.text}`);
    } else {
      lines.push('', '*Tip: Share your qualification, age, and category (e.g., "I am 26, B.Tech, OBC from Karnataka") for an instant eligibility check.*');
    }
    return lines.join('\n');
  }

  const openMatches = matchedJobs.filter((j) => j.is_open);
  const lines = [];
  if (/\b(hi|hello|hey|help)\b/.test(lower) && message.split(/\s+/).length <= 5) {
    return [
      'Welcome to the **governmentjobupdates AI Assistant**.',
      '',
      'Ask me anything about Central Govt, All-State PSCs, PSUs, Banking, Railways, or Defence vacancies:',
      '- *"I am 25, B.Tech, OBC — which PSU and Central jobs fit me?"*',
      '- *"What notifications were released today?"*',
      '- *"Show open vacancies closing within 7 days."* ',
      '- *"Compare APPSC, TGPSC, KPSC, or MPSC openings."* ',
      '',
      `Currently indexing **${openMatches.length}+ highlighted open notifications** as of **${today}**.`,
    ].join('\n');
  }

  const profileBits = [];
  if (profile.qualification && profile.qualification !== 'all') profileBits.push(profile.qualification);
  if (profile.age) profileBits.push(`Age ${profile.age}`);
  if (profile.category && profile.category !== 'General') profileBits.push(profile.category);
  if (profile.pwbd) profileBits.push('PwBD');
  if (profile.state && profile.state !== 'all') profileBits.push(profile.state);

  if (/\btoday|released today|new today\b/.test(lower)) {
    lines.push(`Here are **${matchedJobs.filter((j) => j.is_new_today).length || matchedJobs.length} notifications** released today (**${today}**):`);
  } else if (/\bclosing|deadline|last date|urgent|this week\b/.test(lower)) {
    lines.push(`Found **${openMatches.length} open listings** closing soon — apply before the official deadline:`);
  } else if (profileBits.length) {
    lines.push(`Matched for **${profileBits.join(' • ')}** with age-relaxation rules applied:`);
  } else {
    lines.push(`Here are the **${matchedJobs.length} most relevant notifications**:`);
  }

  lines.push('');
  const deadLineLabel = (j) => {
    if (!j.is_date_verified || j.days_to_deadline === null || j.days_to_deadline === undefined) return 'verify closing date in official PDF';
    if (!j.is_open) return `closed ${j.application_end_date}`;
    return j.days_to_deadline === 0 ? `closes today (${j.application_end_date})` : `${j.days_to_deadline}d left (${j.application_end_date})`;
  };
  for (const job of matchedJobs.slice(0, 6)) {
    const ev = job.evaluation && job.evaluation.status !== 'unknown'
      ? ` — ${job.evaluation.status === 'eligible' ? '✅ Eligible' : job.evaluation.status === 'check' ? '⚠️ Check Notes' : '❌ Outside Limits'}`
      : '';
    lines.push(`- **${job.org_short}: ${job.title}** (${job.vacancies ? job.vacancies.toLocaleString('en-IN') + ' posts' : 'See PDF'}, ${deadLineLabel(job)})${ev}`);
  }
  lines.push('', 'Click any card below to inspect full details, official PDF, or go straight to **Apply Now**.');
  return lines.join('\n');
}

async function callGemini({ message, contextJobs, profile, focusedJob, today }) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(config.GEMINI_API_KEY)}`;
  const systemPrompt = [
    'You are the AI Assistant for governmentjobupdates, a universal English tracker for Indian Central, State, Banking, Railway, Defence, and PSU job notifications.',
    `Today's date (IST) is ${today}.`,
    'Answer strictly using the grounded vacancy JSON below. Do not invent vacancy counts, exam dates, or URLs.',
    'Explain eligibility clearly, including OBC (+3 yrs), SC/ST (+5 yrs), and PwBD relaxations.',
    'Use crisp, professional English suitable for candidates across all Indian states.',
  ].join(' ');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: JSON.stringify({ question: message, profile, focused_job_id: focusedJob?.id || null, vacancies: contextJobs }) }] }],
        generationConfig: { temperature: 0.3, maxOutputTokens: 700 },
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function handleAssistantQuery(db, { message, profile = {}, jobId = null } = {}) {
  const today = getTodayIST();
  const cleanMessage = String(message || '').trim();
  if (!cleanMessage) return { error: 'Please enter a question about government jobs or eligibility.' };

  const effectiveProfile = extractProfileFromMessage(cleanMessage, profile);
  const focusedJob = jobId ? getJobById(db, jobId) : null;
  const allJobs = queryJobs(db, { sort: 'newest' }).items;

  let matchedJobs;
  if (focusedJob) {
    matchedJobs = [{ ...focusedJob, evaluation: evaluateEligibility(focusedJob, effectiveProfile) }];
  } else {
    const lower = cleanMessage.toLowerCase();
    const scored = allJobs
      .map((job) => {
        const { score, evaluation } = scoreJobRelevance(job, lower, effectiveProfile);
        return { ...job, _score: score, evaluation };
      })
      .sort((a, b) => b._score - a._score || a.days_to_deadline - b.days_to_deadline);

    if (/\bclosing|deadline|last date|urgent|this week\b/.test(lower)) {
      matchedJobs = scored.filter((j) => j.is_date_verified && j.is_open && j.days_to_deadline <= 10);
      if (!matchedJobs.length) matchedJobs = scored.filter((j) => j.is_open);
      matchedJobs.sort((a, b) => (a.days_to_deadline ?? 999) - (b.days_to_deadline ?? 999));
    } else if (/\bpsu|maharatna|navratna\b/.test(lower)) {
      matchedJobs = scored.filter((j) => j.category === 'PSUs & Engineering');
    } else if (/\btoday|released today|new today\b/.test(lower)) {
      const todays = scored.filter((j) => j.is_new_today);
      matchedJobs = todays.length ? todays : scored.slice(0, 6);
    } else if (/\bqualify|eligible|match|for me\b/.test(lower)) {
      const elig = scored.filter((j) => j.is_open && (j.evaluation.status === 'eligible' || j.evaluation.status === 'check'));
      matchedJobs = elig.length ? elig : scored.filter((j) => j.is_open);
    } else {
      matchedJobs = scored;
    }
    matchedJobs = matchedJobs.slice(0, 6).map(({ _score, ...rest }) => rest);
  }

  let engine = 'local_rag';
  let reply = null;
  if (config.GEMINI_API_KEY) {
    reply = await callGemini({ message: cleanMessage, contextJobs: matchedJobs, profile: effectiveProfile, focusedJob, today });
    if (reply) engine = 'gemini_rag';
  }
  if (!reply) reply = buildLocalAssistantReply({ message: cleanMessage, focusedJob, matchedJobs, profile: effectiveProfile, today });

  return {
    engine,
    model: engine === 'gemini_rag' ? config.GEMINI_MODEL : 'Local Smart RAG + Eligibility Engine',
    detected_profile: effectiveProfile,
    reply,
    jobs: matchedJobs.map((j) => ({
      id: j.id,
      title: j.title,
      org_short: j.org_short,
      organization: j.organization,
      state: j.state,
      vacancies: j.vacancies,
      notification_date: j.notification_date,
      application_end_date: j.application_end_date,
      days_to_deadline: j.days_to_deadline,
      is_open: j.is_open,
      qualification_summary: j.qualification_summary,
      apply_url: j.apply_url,
      notification_pdf_url: j.notification_pdf_url,
      data_origin: j.data_origin,
      evaluation: j.evaluation,
    })),
  };
}

function getAssistantStatus() {
  return {
    gemini_configured: Boolean(config.GEMINI_API_KEY),
    active_engine: config.GEMINI_API_KEY ? `Gemini (${config.GEMINI_MODEL}) + Local DB RAG` : 'Local Smart RAG + Eligibility Engine',
  };
}

module.exports = { handleAssistantQuery, getAssistantStatus, extractProfileFromMessage };
