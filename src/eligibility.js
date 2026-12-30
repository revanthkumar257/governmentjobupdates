'use strict';

// Maps a user's selected highest qualification to all job qualification levels they can satisfy
const QUAL_COMPATIBILITY = {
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

function getAgeRelaxationYears(job, category = 'General', isPwbd = false) {
  const relaxMap = job.age_relaxation || {};
  const entries = Object.entries(relaxMap);

  // Defence officer entries explicitly specify no category relaxation
  const isStrictDefence = entries.some(([k, v]) =>
    /all candidates|all categories|reserved category/i.test(k) && /no (category |age )?relaxation|strict/i.test(String(v))
  );

  let years = 0;
  let note = 'Standard age limit';

  if (isStrictDefence && !isPwbd) {
    return { years: 0, note: 'No category relaxation (strict entry rule)' };
  }

  if (category === 'OBC') {
    const match = entries.find(([k]) => /obc/i.test(k));
    if (match) {
      const m = String(match[1]).match(/(\d+)\s*year/i);
      years = m ? Number(m[1]) : 3;
      note = `${match[0]}: +${years} yrs`;
    } else if (!isStrictDefence) {
      years = 3;
      note = 'Standard OBC (NCL) relaxation: +3 yrs';
    }
  } else if (category === 'SC' || category === 'ST') {
    const match = entries.find(([k]) => /sc\s*\/?\s*st|backward/i.test(k));
    if (match) {
      const m = String(match[1]).match(/(\d+)\s*year/i);
      years = m ? Number(m[1]) : 5;
      note = `${match[0]}: +${years} yrs`;
    } else if (!isStrictDefence) {
      years = 5;
      note = `Standard ${category} relaxation: +5 yrs`;
    }
  }

  if (isPwbd && !isStrictDefence) {
    const pwbdBonus = category === 'SC' || category === 'ST' ? 15 : category === 'OBC' ? 13 : 10;
    if (pwbdBonus > years) {
      years = pwbdBonus;
      note = `PwBD (${category}): +${years} yrs`;
    }
  }

  return { years, note };
}

/**
 * Evaluates a user profile against a single hydrated job object.
 * Profile: { qualification, age, category ('General'|'EWS'|'OBC'|'SC'|'ST'), state, pwbd }
 */
function evaluateEligibility(job, profile = {}) {
  const hasProfile = Boolean(profile.qualification || profile.age || (profile.category && profile.category !== 'General') || profile.state);
  if (!hasProfile) {
    return { status: 'unknown', label: 'Set profile to check', score: 0, reasons: [] };
  }

  const reasons = [];
  let hardFail = false;
  let caution = false;
  let score = 50;

  // 1. Qualification match
  if (profile.qualification && profile.qualification !== 'all') {
    const accepted = QUAL_COMPATIBILITY[profile.qualification] || [profile.qualification];
    const required = job.qualification_levels || [];
    const matched = required.some((req) => accepted.includes(req));
    if (matched) {
      score += 25;
      reasons.push({ ok: true, text: `Education matches (${required.join(', ')})` });
    } else {
      hardFail = true;
      score -= 40;
      reasons.push({ ok: false, text: `Requires ${required.join(' or ')} (your profile: ${profile.qualification})` });
    }
  }

  // 2. Age match with category relaxation
  if (profile.age !== undefined && profile.age !== null && profile.age !== '') {
    const age = Number(profile.age);
    if (Number.isFinite(age) && age > 0) {
      const minAge = job.min_age ?? 18;
      const baseMax = job.max_age ?? 60;
      const relax = getAgeRelaxationYears(job, profile.category || 'General', Boolean(profile.pwbd));
      const effectiveMax = baseMax + relax.years;

      if (age < minAge) {
        hardFail = true;
        score -= 35;
        reasons.push({ ok: false, text: `Below minimum age ${minAge} yrs (your age: ${age})` });
      } else if (age <= baseMax) {
        score += 20;
        reasons.push({ ok: true, text: `Within standard age limit (${minAge}–${baseMax} yrs)` });
      } else if (age <= effectiveMax) {
        score += 12;
        caution = true;
        reasons.push({ ok: true, text: `Eligible via relaxation: max ${effectiveMax} yrs (${relax.note})` });
      } else {
        hardFail = true;
        score -= 35;
        reasons.push({ ok: false, text: `Exceeds max age ${effectiveMax} yrs (base ${baseMax} + ${relax.years} yrs relaxation)` });
      }
    }
  }

  // 3. State / Domicile check
  if (profile.state && profile.state !== 'all') {
    if (job.state === 'All India') {
      score += 10;
      reasons.push({ ok: true, text: 'All-India vacancy (open to all states)' });
    } else if (job.state === profile.state) {
      score += 15;
      reasons.push({ ok: true, text: `Matches your state (${job.state})` });
    } else {
      caution = true;
      score -= 5;
      reasons.push({ ok: 'warn', text: `${job.state} vacancy (other-state candidates usually apply as General/UR)` });
    }
  }

  // 4. Application status
  if (!job.is_open) {
    hardFail = true;
    reasons.push({ ok: false, text: `Application window closed on ${job.application_end_date}` });
  }

  if (hardFail) {
    return { status: 'ineligible', label: 'Not Eligible', score: Math.max(0, score), reasons };
  }
  if (caution) {
    return { status: 'check', label: 'Eligible (Check Notes)', score: Math.min(100, score), reasons };
  }
  return { status: 'eligible', label: 'Eligible', score: Math.min(100, score), reasons };
}

module.exports = {
  QUAL_COMPATIBILITY,
  getAgeRelaxationYears,
  evaluateEligibility,
};
