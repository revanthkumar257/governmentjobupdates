export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : '#';
  } catch {
    return '#';
  }
}

export function formatNumber(num) {
  if (num === null || num === undefined || Number.isNaN(Number(num))) return 'See PDF';
  return Number(num).toLocaleString('en-IN');
}

export function formatDateShort(iso) {
  if (!iso) return 'TBA';
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function formatDateHeading(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export function formatTimeAgo(iso) {
  if (!iso) return 'Never synced';
  const diffMin = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

export function categoryColorClass(category = '') {
  const c = category.toLowerCase();
  if (c.includes('bank')) return 'cat-banking';
  if (c.includes('rail')) return 'cat-railways';
  if (c.includes('defen') || c.includes('police')) return 'cat-defence';
  if (c.includes('psu') || c.includes('eng')) return 'cat-psu';
  if (c.includes('state')) return 'cat-state';
  if (c.includes('med') || c.includes('health')) return 'cat-medical';
  if (c.includes('teach')) return 'cat-teaching';
  return '';
}

export function showToast(message) {
  const container = document.getElementById('toast-container');
  if (!container) return;
  // Replace previous toast cleanly so messages never pile up on top of headings
  container.innerHTML = '';
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => { if (el.parentNode) el.remove(); }, 3400);
}

export function renderMarkdownLite(raw) {
  const lines = escapeHtml(raw || '').split('\n');
  const out = [];
  let inList = false;
  const inline = (t) => t
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/`(.+?)`/g, '<code class="mono">$1</code>');
  for (const line of lines) {
    const tr = line.trim();
    if (/^[-•]\s+/.test(tr)) {
      if (!inList) { out.push('<ul>'); inList = true; }
      out.push(`<li>${inline(tr.replace(/^[-•]\s+/, ''))}</li>`);
    } else {
      if (inList) { out.push('</ul>'); inList = false; }
      if (tr) out.push(`<p>${inline(tr)}</p>`);
    }
  }
  if (inList) out.push('</ul>');
  return out.join('');
}

const QUAL_MAP = {
  '10th Pass': ['10th Pass'],
  '12th Pass': ['10th Pass', '12th Pass'],
  'ITI / Diploma': ['10th Pass', '12th Pass', 'ITI / Diploma'],
  'Any Graduate': ['10th Pass', '12th Pass', 'Any Graduate'],
  'B.Tech / B.E.': ['10th Pass', '12th Pass', 'ITI / Diploma', 'Any Graduate', 'B.Tech / B.E.'],
  'Science Graduate': ['10th Pass', '12th Pass', 'Any Graduate', 'Science Graduate'],
  'Commerce / Finance': ['10th Pass', '12th Pass', 'Any Graduate', 'Commerce / Finance'],
  'Law (LLB)': ['10th Pass', '12th Pass', 'Any Graduate', 'Law (LLB)'],
  'Medical / Nursing': ['10th Pass', '12th Pass', 'Any Graduate', 'Medical / Nursing'],
  'Post Graduate': ['10th Pass', '12th Pass', 'Any Graduate', 'Post Graduate', 'Science Graduate', 'Commerce / Finance'],
};

export function hasActiveProfile(p = {}) {
  return Boolean(p.qualification || p.age || (p.category && p.category !== 'General') || (p.state && p.state !== 'all') || p.pwbd);
}

export function evaluateClientEligibility(job, profile = {}) {
  if (!hasActiveProfile(profile)) return { status: 'unknown', label: '', reasons: [] };
  const reasons = [];
  let hardFail = false;
  let caution = false;

  if (profile.qualification) {
    const allowed = QUAL_MAP[profile.qualification] || [profile.qualification];
    const req = job.qualification_levels || [];
    if (req.some((r) => allowed.includes(r))) reasons.push(`✓ Education matches (${req.join(', ')})`);
    else { hardFail = true; reasons.push(`✗ Requires ${req.join(' / ')}`); }
  }

  if (profile.age) {
    const age = Number(profile.age);
    const min = job.min_age ?? 18;
    const baseMax = job.max_age ?? 60;
    const isStrict = Object.entries(job.age_relaxation || {}).some(([k, v]) =>
      /all candidates|all categories/i.test(k) && /no (category |age )?relaxation|strict/i.test(String(v))
    );
    let bonus = 0;
    if (!isStrict) {
      if (profile.category === 'OBC') bonus = 3;
      else if (profile.category === 'SC' || profile.category === 'ST') bonus = 5;
      if (profile.pwbd) bonus = Math.max(bonus, profile.category === 'SC' || profile.category === 'ST' ? 15 : profile.category === 'OBC' ? 13 : 10);
    }
    const max = baseMax + bonus;
    if (age < min) { hardFail = true; reasons.push(`✗ Below minimum age (${min} yrs)`); }
    else if (age <= baseMax) reasons.push(`✓ Within standard age limit (${min}–${baseMax} yrs)`);
    else if (age <= max) { caution = true; reasons.push(`! Eligible via +${bonus} yrs relaxation (max ${max} yrs)`); }
    else { hardFail = true; reasons.push(`✗ Exceeds max age limit (${max} yrs incl. relaxation)`); }
  }

  if (profile.state && profile.state !== 'all') {
    if (job.state === 'All India') reasons.push('✓ All-India vacancy');
    else if (job.state === profile.state) reasons.push(`✓ Matches home state (${job.state})`);
    else { caution = true; reasons.push(`! ${job.state} domicile rules apply (UR for others)`); }
  }

  if (!job.is_open) { hardFail = true; reasons.push('✗ Application window closed'); }
  if (hardFail) return { status: 'ineligible', label: 'Not Eligible', reasons };
  if (caution) return { status: 'check', label: 'Check Notes', reasons };
  return { status: 'eligible', label: 'Eligible', reasons };
}
