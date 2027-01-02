import { icon } from './icons.js';
import {
  escapeHtml,
  safeUrl,
  formatNumber,
  formatDateShort,
  formatDateHeading,
  formatTimeAgo,
  categoryColorClass,
  evaluateClientEligibility,
  renderMarkdownLite,
  WHATSAPP_CHANNEL_URL,
  buildJobWhatsAppPost,
} from './ui.js';

export function renderJobCard(job, { savedIds, profile }) {
  const isSaved = savedIds.has(job.id);
  const elig = evaluateClientEligibility(job, profile);
  const catCls = categoryColorClass(job.category);

  let statusPill = '';
  if (!job.is_date_verified) statusPill = `<span class="pill pill-live" title="Official live notice — open notice to confirm closing date">Live Notice</span>`;
  else if (!job.is_open) statusPill = `<span class="pill pill-muted">Closed</span>`;
  else if (job.days_to_deadline === 0) statusPill = `<span class="pill pill-urgent">Closes Today</span>`;
  else if (job.days_to_deadline <= 5) statusPill = `<span class="pill pill-urgent">${job.days_to_deadline}d left</span>`;
  else statusPill = `<span class="pill pill-open">Verified Open</span>`;

  let eligPill = '';
  if (elig.status === 'eligible') eligPill = `<span class="pill pill-open">✓ Eligible</span>`;
  else if (elig.status === 'check') eligPill = `<span class="pill pill-gold">Check Notes</span>`;
  else if (elig.status === 'ineligible') eligPill = `<span class="pill pill-muted">Outside Criteria</span>`;

  const vacLabel = job.vacancies ? formatNumber(job.vacancies) : 'Official';
  const pubLabel = job.notification_date ? formatDateShort(job.notification_date) : 'Not listed';
  const lastDateLabel = job.is_date_verified ? formatDateShort(job.application_end_date) : 'See notice';
  const qualPill = (job.qualification_levels || [])[0] ? `<span class="pill pill-muted">${escapeHtml(job.qualification_levels[0])}</span>` : '';

  return `
    <article class="job-card" data-job-id="${escapeHtml(job.id)}">
      <div class="card-eyebrow">
        <div class="org-lockup">
          <div class="org-badge ${catCls}">${escapeHtml((job.org_short || 'GOV').slice(0, 5))}</div>
          <div class="org-text">
            <div class="org-short">${escapeHtml(job.org_short)}</div>
            <div class="org-state">${escapeHtml(job.state)} &bull; ${escapeHtml(job.category)}</div>
          </div>
        </div>
        <button class="bookmark-btn ${isSaved ? 'saved' : ''}" data-action="bookmark" data-id="${escapeHtml(job.id)}" aria-label="Save job" title="${isSaved ? 'Remove bookmark' : 'Save job'}">
          ${isSaved ? icon('bookmarkFilled') : icon('bookmark')}
        </button>
      </div>

      <h3 class="job-title" data-action="open-detail" data-id="${escapeHtml(job.id)}">${escapeHtml(job.title)}</h3>

      <div class="card-meta-line">
        ${statusPill}
        ${qualPill}
        ${eligPill}
      </div>

      <div class="card-stats">
        <div>
          <div class="cs-label">Published</div>
          <div class="cs-val mono">${escapeHtml(pubLabel)}</div>
        </div>
        <div>
          <div class="cs-label">Last Date</div>
          <div class="cs-val mono" ${job.is_date_verified ? '' : 'style="color:var(--text-muted);"'} title="${job.is_date_verified ? escapeHtml(job.application_end_date) : 'Open official notice to confirm exact last date'}">${escapeHtml(lastDateLabel)}</div>
        </div>
        <div>
          <div class="cs-label">Vacancies</div>
          <div class="cs-val mono">${escapeHtml(vacLabel)}</div>
        </div>
      </div>

      <div class="card-actions">
        <button class="btn-card-details" data-action="open-detail" data-id="${escapeHtml(job.id)}">
          ${icon('fileText')} Details
        </button>
        <a class="btn-card-apply" href="${escapeHtml(safeUrl(job.apply_url))}" target="_blank" rel="noopener noreferrer">
          Apply Now ${icon('external')}
        </a>
      </div>
    </article>
  `;
}

export function renderJobsTable(jobs, { savedIds }) {
  return `
    <div class="surface-panel">
      <div class="table-wrap">
        <table class="editorial-table">
          <thead>
            <tr>
              <th>Organization &amp; Role</th>
              <th>Published</th>
              <th>Posts</th>
              <th>Last Date</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${jobs.map((j) => {
              const isSaved = savedIds.has(j.id);
              const dlClass = !j.is_open ? 'muted' : j.is_date_verified && j.days_to_deadline <= 3 ? 'style="color:var(--danger);font-weight:700;"' : '';
              return `
                <tr>
                  <td>
                    <span class="row-title" data-action="open-detail" data-id="${escapeHtml(j.id)}">${escapeHtml(j.title)}</span>
                    <div class="row-sub">${escapeHtml(j.org_short)} &bull; ${escapeHtml(j.state)}${(j.qualification_levels || []).length ? ` &bull; ${escapeHtml(j.qualification_levels.slice(0, 2).join(', '))}` : ''}</div>
                  </td>
                  <td class="mono" style="white-space:nowrap; font-size:12px;">
                    ${j.notification_date ? escapeHtml(formatDateShort(j.notification_date)) : '<span class="muted">Not listed</span>'}
                  </td>
                  <td class="mono" style="font-weight:600;">${j.vacancies ? escapeHtml(formatNumber(j.vacancies)) : '<span class="muted">—</span>'}</td>
                  <td class="mono" ${dlClass}>
                    ${j.is_date_verified ? escapeHtml(formatDateShort(j.application_end_date)) : '<span class="muted">See notice</span>'}
                    <div class="row-sub">${!j.is_date_verified ? 'Confirm on portal' : j.is_open ? `${j.days_to_deadline}d left` : 'Closed'}</div>
                  </td>
                  <td>
                    <div style="display:flex; align-items:center; gap:6px;">
                      <button class="bookmark-btn ${isSaved ? 'saved' : ''}" data-action="bookmark" data-id="${escapeHtml(j.id)}" aria-label="Save">${isSaved ? icon('bookmarkFilled') : icon('bookmark')}</button>
                      <a class="btn-card-apply" href="${escapeHtml(safeUrl(j.apply_url))}" target="_blank" rel="noopener noreferrer">Apply ${icon('external')}</a>
                    </div>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

export function renderDashboard(data, state) {
  const { metrics, today, today_jobs, closing_soon_jobs, recent_jobs, by_category, by_category_vacancies, top_states, last_sync } = data;

  const sectorOrder = [
    ['Central Govt', 'UPSC, SSC & Ministries'],
    ['PSUs & Engineering', 'ONGC, NTPC, ISRO, DRDO, HAL'],
    ['State PSC', 'All 28 States + UTs'],
    ['Banking', 'SBI, IBPS, RBI & NABARD'],
    ['Railways', 'RRB NTPC, ALP & Group D'],
    ['Defence & Police', 'Army, Navy, IAF & Police'],
    ['Teaching', 'KVS, NVS & State TET'],
    ['Medical & Health', 'AIIMS, ESIC & CMS'],
  ];

  const syncLine = last_sync
    ? `Synced ${formatTimeAgo(last_sync.finished_at || last_sync.started_at)} • ${last_sync.sources_live}/${last_sync.sources_checked} live`
    : `${metrics.sources_enabled} official portals tracked`;

  return `
    <section class="hero-split">
      <div>
        <div class="hero-eyebrow">
          <span class="live-pulse"></span>
          <span>${escapeHtml(formatDateHeading(today))} &bull; IST</span>
        </div>
        <h1 class="hero-headline">Every Indian government vacancy, <em>verified &amp; organized</em> daily.</h1>
        <p class="hero-sub">Track Central Government, all 28 State PSCs, Maharatna &amp; Navratna PSUs, Banking, Railways, Defence, and Health notifications in one calm, reliable workspace.</p>
        <div class="hero-actions">
          <button class="btn-primary" data-route-go="by-date">Browse Today's Notices ${icon('arrowRight')}</button>
          <button class="btn-secondary" data-route-go="current-affairs">Daily Current Affairs</button>
          <button class="btn-ghost" data-action="open-ai">${icon('sparkles')} AI Assistant</button>
        </div>
      </div>

      <aside class="briefing-card" aria-label="Daily Briefing Summary">
        <div class="briefing-header">
          <span class="briefing-label">Daily Briefing</span>
          <button class="briefing-sync-btn" data-action="run-sync">${icon('refresh')} Sync Now</button>
        </div>
        <div class="briefing-grid">
          <div class="b-stat" data-route-go="by-date">
            <div class="b-stat-num">${formatNumber(metrics.today_count)}</div>
            <div class="b-stat-label">Notices Found Today</div>
          </div>
          <div class="b-stat" data-route-go="jobs">
            <div class="b-stat-num">${formatNumber(metrics.active_notices)}</div>
            <div class="b-stat-label">Active Notices (${metrics.verified_deadline_count} verified date)</div>
          </div>
          <div class="b-stat" data-route-go="current-affairs">
            <div class="b-stat-num" id="briefing-ca-num">${formatNumber(metrics.ca_today || metrics.ca_total)}</div>
            <div class="b-stat-label" id="briefing-ca-label">Current Affairs (${formatNumber(metrics.ca_total)} this week)</div>
          </div>
          <div class="b-stat" data-route-go="deadlines">
            <div class="b-stat-num">${formatNumber(metrics.closing_soon_count)}</div>
            <div class="b-stat-label">Verified Closing in 7d</div>
          </div>
        </div>
        <div class="briefing-foot">
          <span id="briefing-sync-line">${escapeHtml(syncLine)}</span>
          <span id="briefing-live-hint"><span class="live-tag"><span class="live-dot"></span>Live</span> News (5m) &bull; Jobs (3h)</span>
        </div>
      </aside>
    </section>

    <section class="section-block">
      <div class="section-head">
        <div>
          <div class="section-kicker">Browse by Sector</div>
          <h2 class="section-title">Central, State &amp; PSU Categories</h2>
        </div>
        <button class="link-btn" data-route-go="jobs">View all vacancies →</button>
      </div>
      <div class="sector-strip">
        ${sectorOrder.map(([cat, sub]) => `
          <button class="sector-tile" data-quick-cat="${escapeHtml(cat)}">
            <div>
              <div class="sector-name">${escapeHtml(cat)}</div>
              <div class="sector-sub">${escapeHtml(sub)}</div>
            </div>
            <span class="sector-count">${by_category[cat] || 0}</span>
          </button>
        `).join('')}
      </div>
    </section>

    <section class="section-block">
      <div class="section-head">
        <div>
          <div class="section-kicker">Open for Application</div>
          <h2 class="section-title">Currently Open Vacancies (${formatNumber(metrics.active_notices)})</h2>
        </div>
        <button class="link-btn" data-route-go="jobs">See all ${formatNumber(metrics.active_notices)} active →</button>
      </div>
      ${today_jobs.length
        ? `<div class="jobs-grid">${today_jobs.slice(0, 3).map((j) => renderJobCard(j, state)).join('')}</div>
           ${metrics.active_notices > 3
             ? `<div class="load-more-bar">
                  <span>Showing top <strong>3</strong> of <strong class="mono">${formatNumber(metrics.active_notices)}</strong> open notices (future closing dates prioritized first).</span>
                  <button class="btn-primary" data-route-go="jobs">See All ${formatNumber(metrics.active_notices)} Open Vacancies ${icon('arrowRight')}</button>
                </div>`
             : ''}`
        : `<div class="surface-panel empty-state"><p>No active open notices cached yet. Click <strong>Sync Now</strong> to pull live government portals.</p></div>`
      }
    </section>

    <section class="section-block">
      <div class="wa-banner">
        <div class="wa-banner-copy">
          <div class="wa-banner-icon">${icon('whatsapp')}</div>
          <div>
            <h3 class="wa-banner-title">Get Daily Govt Job Alerts on WhatsApp</h3>
            <p class="wa-banner-sub">Join the official <strong>governmentjobupdates</strong> channel for free daily Central, State PSC, PSU openings &amp; exam-wise Current Affairs.</p>
          </div>
        </div>
        <div class="wa-banner-actions">
          <button class="btn-secondary" data-action="copy-daily-wa">${icon('copy')} Copy Today's Post</button>
          <a class="btn-wa" href="${escapeHtml(WHATSAPP_CHANNEL_URL)}" target="_blank" rel="noopener noreferrer">${icon('whatsapp')} Join WhatsApp Channel ${icon('external')}</a>
        </div>
      </div>
    </section>

    <section class="section-block">
      <div class="split-layout">
        <div>
          <div class="section-head">
            <div>
              <div class="section-kicker">Recent Filings</div>
              <h2 class="section-title">Previously Announced</h2>
            </div>
            <button class="link-btn" data-route-go="jobs">Browse full directory →</button>
          </div>
          ${renderJobsTable(recent_jobs.slice(0, 8), state)}
        </div>

        <aside style="display:flex; flex-direction:column; gap:20px;">
          <div>
            <div class="section-head">
              <div>
                <div class="section-kicker">Urgent Watchlist</div>
                <h2 class="section-title">Closing Soon</h2>
              </div>
              <button class="link-btn" data-route-go="deadlines">See all →</button>
            </div>
            <div class="surface-panel">
              ${closing_soon_jobs.length
                ? closing_soon_jobs.map((j) => `
                  <div class="watchlist-item" data-action="open-detail" data-id="${escapeHtml(j.id)}">
                    <div style="min-width:0; flex:1;">
                      <div class="wl-title">${escapeHtml(j.org_short)} — ${escapeHtml(j.title)}</div>
                      <div class="wl-meta mono">${escapeHtml(formatDateShort(j.application_end_date))} &bull; ${formatNumber(j.vacancies)} posts</div>
                    </div>
                    <span class="pill ${j.days_to_deadline <= 3 ? 'pill-urgent' : 'pill-gold'}">${j.days_to_deadline === 0 ? 'Today' : `${j.days_to_deadline}d`}</span>
                  </div>
                `).join('')
                : `<div class="panel-pad muted">No deadlines closing in the next 7 days.</div>`
              }
            </div>
          </div>

          <div class="surface-panel panel-pad">
            <div class="section-kicker">State Coverage</div>
            <h3 style="margin:0 0 12px; font-family:var(--font-display); font-size:17px;">${metrics.states_covered} States &amp; UTs Monitored</h3>
            <div class="state-pill-cloud" style="margin-bottom:14px;">
              ${top_states.slice(0, 12).map((s) => `
                <button class="state-chip" data-quick-state="${escapeHtml(s.state)}">${escapeHtml(s.state)} <span class="mono muted">${s.count}</span></button>
              `).join('')}
            </div>
            <button class="btn-secondary" style="width:100%;" data-route-go="states">Open All-States PSC Directory ${icon('arrowRight')}</button>
          </div>
        </aside>
      </div>
    </section>
  `;
}

export function renderDateWise(data, state) {
  const { groups, total_jobs } = data;
  const selectedDate = state.selectedDate || 'all';
  const visible = selectedDate === 'all' ? groups : groups.filter((g) => g.date === selectedDate);
  const perDateLimits = state.dateGroupLimits || {};

  return `
    <div class="page-header">
      <div>
        <div class="section-kicker">Chronological Archive</div>
        <h1 class="page-title">Daily Notification Feed</h1>
        <p class="page-subtitle">All government vacancies grouped by release date (${formatNumber(total_jobs)} notifications in the last 30 days).</p>
      </div>
      <div style="display:flex; gap:10px; align-items:center;">
        <input id="date-jump-input" type="date" value="${selectedDate !== 'all' ? escapeHtml(selectedDate) : ''}" style="height:36px; padding:0 12px; border-radius:999px; border:1px solid var(--border); background:var(--surface);">
        ${selectedDate !== 'all' ? `<button class="btn-secondary" data-select-date="all">All Dates</button>` : ''}
      </div>
    </div>

    <div class="date-strip">
      <button class="date-chip ${selectedDate === 'all' ? 'active' : ''}" data-select-date="all">
        <span class="date-chip-day">All Days</span>
        <span class="date-chip-cnt">${formatNumber(total_jobs)} jobs</span>
      </button>
      ${groups.map((g) => `
        <button class="date-chip ${selectedDate === g.date ? 'active' : ''}" data-select-date="${escapeHtml(g.date)}">
          <span class="date-chip-day">${escapeHtml(g.date === 'undated' ? 'No Date' : (g.label === 'Today' || g.label === 'Yesterday' ? g.label : formatDateShort(g.date).replace(/ \d{4}$/, '')))}</span>
          <span class="date-chip-cnt">${formatNumber(g.count)} jobs</span>
        </button>
      `).join('')}
    </div>

    ${visible.length
      ? visible.map((g) => {
          const limit = perDateLimits[g.date] || 12;
          const shownJobs = g.jobs.slice(0, limit);
          const remaining = g.jobs.length - shownJobs.length;
          return `
            <section class="date-group">
              <div class="date-group-header">
                <div class="date-group-title">
                  <span>${escapeHtml(g.date === 'undated' ? g.label : (g.label === 'Today' || g.label === 'Yesterday' ? `${g.label} — ${formatDateHeading(g.date)}` : formatDateHeading(g.date)))}</span>
                  ${g.label === 'Today' ? `<span class="pill pill-gold">Latest</span>` : ''}
                </div>
                <span class="mono muted" style="font-size:12.5px;">${formatNumber(g.count)} notices${g.vacancies ? ` &bull; ${formatNumber(g.vacancies)} posts` : ''}</span>
              </div>
              <div class="jobs-grid">${shownJobs.map((j) => renderJobCard(j, state)).join('')}</div>
              ${remaining > 0
                ? `<div class="load-more-bar">
                     <span>Showing <strong>${shownJobs.length}</strong> of <strong class="mono">${formatNumber(g.jobs.length)}</strong> notices for ${escapeHtml(g.label)}.</span>
                     <button class="btn-primary" data-load-more-date="${escapeHtml(g.date)}">Load More (${Math.min(24, remaining)} of ${remaining} left)</button>
                     <button class="btn-secondary" data-show-all-date="${escapeHtml(g.date)}">Show All ${formatNumber(g.jobs.length)}</button>
                   </div>`
                : ''}
            </section>
          `;
        }).join('')
      : `<div class="surface-panel empty-state"><p>No notifications match this date.</p><button class="btn-secondary" data-select-date="all">Show All Dates</button></div>`
    }
  `;
}

export function renderJobsDirectory(result, facets, state) {
  const f = state.filters;
  const opt = (val, cur, label = val) => `<option value="${escapeHtml(val)}" ${cur === val ? 'selected' : ''}>${escapeHtml(label)}</option>`;
  const viewMode = state.jobsViewMode || 'cards';
  const limit = state.jobsPageLimit || 18;
  const shown = result.items.slice(0, limit);
  const remaining = result.items.length - shown.length;

  const activeChips = [];
  if (f.q) activeChips.push(['q', `Search: "${f.q}"`]);
  if (f.category !== 'all') activeChips.push(['category', f.category]);
  if (f.state !== 'all') activeChips.push(['state', f.state]);
  if (f.qualification !== 'all') activeChips.push(['qualification', f.qualification]);
  if (f.organization !== 'all') activeChips.push(['organization', f.organization]);
  if (f.deadline !== 'all') activeChips.push(['deadline', `Deadline: ${f.deadline}`]);
  if (f.dateStatus && f.dateStatus !== 'all') activeChips.push(['dateStatus', f.dateStatus === 'verified' ? 'Verified Dates Only' : 'Check PDF']);

  return `
    <div class="page-header">
      <div>
        <div class="section-kicker">Complete Directory</div>
        <h1 class="page-title">All Government Vacancies</h1>
        <p class="page-subtitle">Filter across Central Govt, all 28 States, PSUs, Banking, Railways, Defence, Teaching &amp; Medical.</p>
      </div>
      <div style="display:flex; gap:10px; align-items:center;">
        <div class="view-toggle">
          <button data-set-view="cards" class="${viewMode === 'cards' ? 'active' : ''}">Cards</button>
          <button data-set-view="table" class="${viewMode === 'table' ? 'active' : ''}">Table</button>
        </div>
        <button class="btn-secondary" data-action="open-profile">Match My Profile</button>
      </div>
    </div>

    <div class="filter-panel">
      <div class="filter-grid">
        <label class="field"><span>Sector</span><select data-filter="category">${opt('all', f.category, 'All Sectors')}${facets.categories.map((c) => opt(c, f.category)).join('')}</select></label>
        <label class="field"><span>State (incl. All India)</span><select data-filter="state">${opt('all', f.state, 'All States & UTs')}${facets.states.map((s) => opt(s, f.state)).join('')}</select></label>
        <label class="field"><span>Qualification</span><select data-filter="qualification">${opt('all', f.qualification, 'All Qualifications')}${facets.qualifications.map((q) => opt(q, f.qualification)).join('')}</select></label>
        <label class="field"><span>Organization</span><select data-filter="organization">${opt('all', f.organization, 'All Boards')}${facets.organizations.map((o) => opt(o.short_name, f.organization, `${o.short_name} — ${o.name}`)).join('')}</select></label>
        <label class="field"><span>Date Status</span><select data-filter="dateStatus">${opt('all', f.dateStatus || 'all', 'All Active Notices')}${opt('verified', f.dateStatus || 'all', 'Verified Closing Date')}${opt('check_pdf', f.dateStatus || 'all', 'Verify Date in PDF')}</select></label>
        <label class="field"><span>Deadline</span><select data-filter="deadline">${opt('all', f.deadline, 'Any Deadline')}${opt('today', f.deadline, 'Closing Today')}${opt('7days', f.deadline, 'Next 7 Days')}${opt('30days', f.deadline, 'Next 30 Days')}${opt('closed', f.deadline, 'Closed Archive')}</select></label>
        <label class="field"><span>Sort By</span><select data-filter="sort">${opt('newest', f.sort, 'Newest First')}${opt('deadline', f.sort, 'Closing Soonest')}${opt('vacancies', f.sort, 'Most Vacancies')}${opt('org', f.sort, 'Organization A–Z')}</select></label>
      </div>
      <div class="filter-bar-footer">
        <span>Showing <strong class="mono">${shown.length}</strong> of <strong class="mono">${formatNumber(result.total)}</strong> notification(s)</span>
        <button class="btn-ghost" data-action="reset-filters">Reset filters</button>
      </div>
    </div>

    ${activeChips.length ? `<div class="active-chips">${activeChips.map(([key, label]) => `<button class="active-chip" data-clear-filter="${escapeHtml(key)}">${escapeHtml(label)} &times;</button>`).join('')}</div>` : ''}

    ${shown.length
      ? `${viewMode === 'table'
          ? renderJobsTable(shown, state)
          : `<div class="jobs-grid">${shown.map((j) => renderJobCard(j, state)).join('')}</div>`}
         ${remaining > 0
           ? `<div class="load-more-bar">
                <span>Showing <strong>${shown.length}</strong> of <strong class="mono">${formatNumber(result.total)}</strong> vacancies.</span>
                <button class="btn-primary" data-action="load-more-jobs">Load More (+${Math.min(24, remaining)})</button>
              </div>`
           : ''}`
      : `<div class="surface-panel empty-state"><p>No job notifications match these filters.</p><button class="btn-primary" data-action="reset-filters">Reset Filters</button></div>`
    }
  `;
}

export function renderStatesDirectory(data) {
  const states = data.states || [];
  const allIndiaOpen = (states.find((s) => s.state === 'All India') || {}).open_jobs || 0;
  return `
    <div class="page-header">
      <div>
        <div class="section-kicker">Nationwide Multi-Department Coverage</div>
        <h1 class="page-title">All States &amp; Central Departments</h1>
        <p class="page-subtitle">Tracks State PSCs, Subordinate Selection Boards, Police Boards, High Courts, Teaching, Health, Power Utilities &amp; All-India Central/PSU agencies across all 28 states, Delhi &amp; J&amp;K.</p>
      </div>
      <input id="state-filter-input" type="search" placeholder="Filter states…" style="height:38px; padding:0 14px; border-radius:999px; border:1px solid var(--border); background:var(--surface); width:220px;">
    </div>

    <div class="states-grid" id="states-grid">
      ${states.map((s) => `
        <div class="state-card" data-state-name="${escapeHtml(s.state.toLowerCase())}">
          <div class="state-card-top">
            <h3>${escapeHtml(s.state)}</h3>
            <span class="pill ${s.open_jobs > 0 ? 'pill-open' : 'pill-muted'}">${s.state === 'All India' ? `${s.open_jobs} active` : `${s.open_jobs} state`}</span>
          </div>
          <div class="muted" style="font-size:12px;">
            ${s.state === 'All India'
              ? `${s.boards.length} Central, PSU, Banking, Railway, Defence &amp; Health agencies`
              : `${s.boards.length} dept(s) tracked` + (allIndiaOpen > 0 ? ` &bull; +<strong>${allIndiaOpen}</strong> All-India jobs eligible` : '')}
          </div>
          <div class="board-link-list">
            ${s.boards.slice(0, 8).map((b) => `
              <a class="board-link" href="${escapeHtml(safeUrl(b.portal_url))}" target="_blank" rel="noopener noreferrer">${escapeHtml(b.short_name)} ${icon('external')}</a>
            `).join('')}
            ${s.boards.length > 8 ? `<span class="board-link">+${s.boards.length - 8} more</span>` : ''}
          </div>
          <button class="btn-card-details" style="align-self:flex-start; margin-top:auto;" data-quick-state="${escapeHtml(s.state)}">
            View ${escapeHtml(s.state === 'All India' ? 'Central & PSU' : s.state)} Jobs ${icon('arrowRight')}
          </button>
        </div>
      `).join('')}
    </div>
  `;
}

export function renderDeadlines(result, state) {
  const bucket = state.deadlineBucket || '7days';
  const tabs = [['today', 'Closing Today'], ['3days', 'Next 3 Days'], ['7days', 'Next 7 Days'], ['30days', 'Next 30 Days'], ['closed', 'Closed Archive']];
  return `
    <div class="page-header">
      <div>
        <div class="section-kicker">Urgency Tracker</div>
        <h1 class="page-title">Application Deadlines</h1>
        <p class="page-subtitle">Prioritize applications before official closing dates pass.</p>
      </div>
    </div>
    <div class="pill-tabs">
      ${tabs.map(([id, label]) => `<button class="filter-chip ${bucket === id ? 'active' : ''}" data-deadline-bucket="${id}">${label}</button>`).join('')}
    </div>
    ${result.items.length
      ? `<div class="jobs-grid">${result.items.map((j) => renderJobCard(j, state)).join('')}</div>`
      : `<div class="surface-panel empty-state"><p>No vacancies in this deadline window.</p></div>`
    }
  `;
}

export function renderSaved(jobs, state) {
  return `
    <div class="page-header">
      <div>
        <div class="section-kicker">Personal Watchlist</div>
        <h1 class="page-title">Saved Vacancies (${jobs.length})</h1>
        <p class="page-subtitle">Bookmarked notifications stored locally in your browser.</p>
      </div>
      ${jobs.length ? `<button class="btn-secondary" data-action="clear-saved">Clear Saved</button>` : ''}
    </div>
    ${jobs.length
      ? `<div class="jobs-grid">${jobs.map((j) => renderJobCard(j, state)).join('')}</div>`
      : `<div class="surface-panel empty-state"><p>No saved jobs yet. Click the bookmark icon on any vacancy to keep track of it here.</p><button class="btn-primary" data-route-go="jobs">Browse Vacancies</button></div>`
    }
  `;
}

export function renderSources(data) {
  const { sources, sync, runs } = data;
  const badge = (st) => {
    if (st === 'live') return `<span class="pill pill-live">Live</span>`;
    if (st === 'blocked_or_captcha') return `<span class="pill pill-gold">CAPTCHA / Blocked</span>`;
    if (st === 'unreachable') return `<span class="pill pill-urgent">Unreachable</span>`;
    return `<span class="pill pill-muted">Pending</span>`;
  };
  return `
    <div class="page-header">
      <div>
        <div class="section-kicker">Automated Ingestion</div>
        <h1 class="page-title">Official Sources Registry (${sources.length})</h1>
        <p class="page-subtitle">Polls ${sources.filter((s) => s.enabled).length} enabled Central, PSU &amp; State PSC portals every <strong>${sync.interval_hours} hours</strong> (${sync.auto_sync_enabled ? 'Scheduler Active' : 'Disabled'}).</p>
      </div>
      <button class="btn-primary" data-action="run-sync" ${sync.in_progress ? 'disabled' : ''}>${icon('refresh')} ${sync.in_progress ? 'Syncing…' : 'Sync All Portals'}</button>
    </div>

    <div class="surface-panel panel-pad" style="margin-bottom:20px;">
      <div class="section-kicker" style="margin-bottom:10px;">Add Custom Official Feed</div>
      <form id="add-source-form" class="filter-grid" style="align-items:end;">
        <label class="field"><span>Organization Name</span><input name="name" required placeholder="e.g. ISRO Propulsion Complex"></label>
        <label class="field"><span>Short Name</span><input name="short_name" required placeholder="e.g. IPRC"></label>
        <label class="field"><span>Sector</span><select name="category"><option>Central Govt</option><option>PSUs &amp; Engineering</option><option>State PSC</option><option>Banking</option><option>Railways</option><option>Defence &amp; Police</option><option>Teaching</option><option>Medical &amp; Health</option></select></label>
        <label class="field"><span>State</span><input name="state" value="All India"></label>
        <label class="field"><span>Official Feed / Careers URL</span><input name="feed_url" type="url" required placeholder="https://..."></label>
        <label class="field"><span>Feed Type</span><select name="feed_type"><option value="html">HTML</option><option value="rss">RSS / Atom</option></select></label>
        <button class="btn-primary" type="submit" style="height:36px;">${icon('plus')} Add Source</button>
      </form>
    </div>

    <div class="surface-panel" style="margin-bottom:20px;">
      <div class="table-wrap">
        <table class="editorial-table">
          <thead><tr><th>Board &amp; Portal</th><th>Sector / State</th><th>Type</th><th>Status</th><th>Last Checked</th><th>Active</th></tr></thead>
          <tbody>
            ${sources.map((s) => `
              <tr>
                <td>
                  <div style="font-weight:700;">${escapeHtml(s.short_name)} — ${escapeHtml(s.name)}</div>
                  <a class="row-sub" href="${escapeHtml(safeUrl(s.portal_url))}" target="_blank" rel="noopener noreferrer">${escapeHtml(s.portal_url)} ${icon('external')}</a>
                  ${s.last_message ? `<div class="source-err-msg">${escapeHtml(s.last_message)}</div>` : ''}
                </td>
                <td><div style="font-size:12.5px; font-weight:600;">${escapeHtml(s.category)}</div><div class="row-sub">${escapeHtml(s.state)}</div></td>
                <td class="mono" style="text-transform:uppercase; font-size:11px;">${escapeHtml(s.feed_type)}</td>
                <td>${badge(s.last_status)}</td>
                <td class="muted">${escapeHtml(formatTimeAgo(s.last_checked_at))}</td>
                <td><label class="switch"><input type="checkbox" data-action="toggle-source" data-id="${escapeHtml(s.id)}" ${s.enabled ? 'checked' : ''}><span class="slider"></span></label></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>

    ${runs.length ? `
      <div class="surface-panel">
        <div class="panel-pad" style="padding-bottom:10px;"><div class="section-kicker">Sync Audit Log</div></div>
        <div class="table-wrap">
          <table class="editorial-table">
            <thead><tr><th>Run</th><th>Trigger</th><th>Status</th><th>Checked</th><th>Live</th><th>New Added</th></tr></thead>
            <tbody>
              ${runs.map((r) => `
                <tr>
                  <td class="mono">#${r.id} <span class="muted">${escapeHtml(formatTimeAgo(r.started_at))}</span></td>
                  <td>${escapeHtml(r.reason)}</td>
                  <td><span class="pill ${r.status === 'success' ? 'pill-live' : r.status === 'partial' ? 'pill-gold' : 'pill-muted'}">${escapeHtml(r.status)}</span></td>
                  <td class="mono">${r.sources_checked}</td>
                  <td class="mono">${r.sources_live}</td>
                  <td class="mono">+${r.new_jobs_added}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    ` : ''}
  `;
}

export function renderDetailDrawer(job, { savedIds, profile }) {
  const isSaved = savedIds.has(job.id);
  const elig = evaluateClientEligibility(job, profile);
  const breakdown = Object.entries(job.vacancy_breakdown || {});
  const fees = Object.entries(job.fees || {});
  const relax = Object.entries(job.age_relaxation || {});

  return `
    <div class="detail-header">
      <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px;">
        <div>
          <div style="display:flex; flex-wrap:wrap; gap:6px; margin-bottom:10px;">
            <span class="pill pill-gold">${escapeHtml(job.org_short)}</span>
            <span class="pill pill-muted">${escapeHtml(job.category)}</span>
            <span class="pill pill-muted">${escapeHtml(job.state)}</span>
            ${job.data_origin === 'live_official' ? `<span class="pill pill-live">Live Official</span>` : `<span class="pill pill-muted">Reference</span>`}
          </div>
          <h2 style="margin:0; font-family:var(--font-serif); font-size:23px; font-weight:600; line-height:1.25;">${escapeHtml(job.title)}</h2>
          <p class="muted" style="margin:5px 0 0; font-size:12.5px;">${escapeHtml(job.organization)} &bull; <span class="mono">${escapeHtml(job.advt_no)}</span></p>
        </div>
        <button class="icon-btn" data-action="close-detail" aria-label="Close details">${icon('x')}</button>
      </div>
    </div>

    <div class="detail-body">
      ${elig.status !== 'unknown' ? `
        <div class="elig-box ${elig.status}">
          <strong>Eligibility Check: ${escapeHtml(elig.label)}</strong>
          <ul>${elig.reasons.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}</ul>
        </div>
      ` : ''}

      <div class="detail-section">
        <h4>Vacancies &amp; Pay Scale</h4>
        <table class="kv-table">
          <tr><td>Total Vacancies</td><td class="mono">${escapeHtml(formatNumber(job.vacancies))}</td></tr>
          <tr><td>Department</td><td>${escapeHtml(job.department)}</td></tr>
          <tr><td>Pay / Salary Scale</td><td>${escapeHtml(job.salary_scale || 'See Official PDF')}</td></tr>
          ${breakdown.length ? `<tr><td>Breakdown</td><td class="mono">${breakdown.map(([k, v]) => `${escapeHtml(k)}: ${escapeHtml(v)}`).join(' • ')}</td></tr>` : ''}
        </table>
      </div>

      <div class="detail-section">
        <h4>Important Dates</h4>
        <table class="kv-table">
          <tr><td>Notification Released</td><td class="mono">${job.notification_date ? escapeHtml(formatDateShort(job.notification_date)) : 'Date not listed on portal'}</td></tr>
          <tr><td>Application Start</td><td class="mono">${escapeHtml(formatDateShort(job.application_start_date))}</td></tr>
          <tr><td>Closing Date</td><td class="mono">${job.is_date_verified ? `${escapeHtml(formatDateShort(job.application_end_date))} ${job.is_open ? `(${job.days_to_deadline}d left)` : '(Closed)'}` : 'Not stated in link — verify in official PDF'}</td></tr>
          <tr><td>Exam Date</td><td class="mono">${job.exam_date ? escapeHtml(formatDateShort(job.exam_date)) : 'Notified later / No written exam'}</td></tr>
        </table>
      </div>

      <div class="detail-section">
        <h4>Eligibility &amp; Educational Qualifications</h4>
        <p style="margin:0 0 8px; font-weight:600;">${escapeHtml(job.qualification_summary)}</p>
        <p class="muted" style="margin:0; font-size:12.5px;">${escapeHtml(job.eligibility_details)}</p>
      </div>

      <div class="detail-section">
        <h4>Age Limit &amp; Relaxation</h4>
        <table class="kv-table">
          <tr><td>Standard Age Limit</td><td class="mono">${job.min_age ?? '—'}–${job.max_age ?? '—'} years</td></tr>
          ${relax.map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`).join('')}
        </table>
      </div>

      <div class="detail-section">
        <h4>Application Fees</h4>
        <table class="kv-table">
          ${fees.map(([k, v]) => `<tr><td>${escapeHtml(k === 'mode' ? 'Payment Mode' : k)}</td><td>${escapeHtml(v)}</td></tr>`).join('')}
        </table>
      </div>

      <div class="detail-section">
        <h4>Selection Process &amp; Exam Details</h4>
        <div class="stage-list">
          ${(job.selection_process || []).map((s, idx) => `${idx > 0 ? '<span class="muted">→</span>' : ''}<span class="stage-pill">${idx + 1}. ${escapeHtml(s)}</span>`).join('')}
        </div>
        <p style="margin:0; font-size:13px;">${escapeHtml(job.exam_details)}</p>
      </div>

      <div class="detail-section">
        <h4>Official Links &amp; Notification PDF</h4>
        <div style="display:flex; flex-wrap:wrap; gap:10px;">
          <a class="btn-secondary" href="${escapeHtml(safeUrl(job.notification_pdf_url))}" target="_blank" rel="noopener noreferrer">${icon('fileText')} Notification PDF ${icon('external')}</a>
          <a class="btn-secondary" href="${escapeHtml(safeUrl(job.official_website))}" target="_blank" rel="noopener noreferrer">Official Board Site ${icon('external')}</a>
          <button class="btn-secondary" data-action="ask-about-job" data-id="${escapeHtml(job.id)}">${icon('sparkles')} Ask AI About This Job</button>
        </div>
      </div>

      <div class="detail-section share-box">
        <h4>Share &amp; WhatsApp Channel Alerts</h4>
        <p class="muted" style="margin:0 0 10px; font-size:12.5px;">Share a link directly to this page so candidates can review eligibility, PDF &amp; Apply Now.</p>
        <div style="display:flex; flex-wrap:wrap; gap:8px;">
          <a class="btn-wa" href="https://wa.me/?text=${encodeURIComponent(buildJobWhatsAppPost(job))}" target="_blank" rel="noopener noreferrer">${icon('whatsapp')} Share on WhatsApp</a>
          <button class="btn-secondary" data-action="copy-wa-post" data-id="${escapeHtml(job.id)}">${icon('copy')} Copy Channel Post</button>
          <button class="btn-secondary" data-action="copy-job-link" data-id="${escapeHtml(job.id)}">${icon('copy')} Copy Link</button>
        </div>
        <a class="wa-inline-link" href="${escapeHtml(WHATSAPP_CHANNEL_URL)}" target="_blank" rel="noopener noreferrer">${icon('whatsapp')} Join our free WhatsApp Channel for daily updates →</a>
      </div>
    </div>

    <div class="detail-sticky-footer">
      <button class="btn-secondary" data-action="bookmark" data-id="${escapeHtml(job.id)}">${isSaved ? icon('bookmarkFilled') : icon('bookmark')} ${isSaved ? 'Saved' : 'Save'}</button>
      <a class="btn-primary" href="${escapeHtml(safeUrl(job.apply_url))}" target="_blank" rel="noopener noreferrer">Apply Now on Official Portal ${icon('external')}</a>
    </div>
  `;
}

function caTopicVisual(topic = '') {
  const t = topic.toLowerCase();
  if (t.includes('polity')) return { cls: 'topic-polity', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-8h6v8"/></svg>' };
  if (t.includes('economy') || t.includes('bank')) return { cls: 'topic-economy', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/></svg>' };
  if (t.includes('international')) return { cls: 'topic-intl', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>' };
  if (t.includes('science') || t.includes('tech')) return { cls: 'topic-science', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="2.5"/><path d="M12 2v4m0 12v4M4.93 4.93l2.83 2.83m8.48 8.48 2.83 2.83M2 12h4m12 0h4M4.93 19.07l2.83-2.83m8.48-8.48 2.83-2.83"/></svg>' };
  if (t.includes('defence') || t.includes('security')) return { cls: 'topic-defence', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>' };
  if (t.includes('env')) return { cls: 'topic-env', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/></svg>' };
  if (t.includes('sport') || t.includes('award')) return { cls: 'topic-sports', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>' };
  return { cls: 'topic-national', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-2 2Zm0 0a2 2 0 0 1-2-2v-9c0-1.1.9-2 2-2h2"/><path d="M18 14h-8"/><path d="M15 18h-5"/><path d="M10 6h8v4h-8V6Z"/></svg>' };
}

export function renderCurrentAffairs(data, state) {
  const f = state.caFilters || { exam: 'all', topic: 'all', scope: 'all', days: '7', q: '' };
  const examTabs = [
    ['all', 'All Headlines'],
    ['UPSC CSE', 'UPSC CSE'],
    ['SSC CGL', 'SSC CGL / CHSL'],
    ['Banking', 'Banking (IBPS/SBI/RBI)'],
    ['RRB', 'RRB Railways'],
    ['State PSCs', 'State PSCs'],
    ['Defence', 'Defence (CDS/AFCAT)'],
  ];
  const topics = ['all', 'Polity & Governance', 'Economy & Banking', 'International', 'Science & Tech', 'Defence & Security', 'Environment', 'Sports & Awards', 'National Affairs'];
  const items = data.items || [];
  const savedCa = state.savedCaIds || new Set();

  return `
    <div class="page-header">
      <div>
        <div class="section-kicker">India &amp; World Daily Digest</div>
        <h1 class="page-title">Daily Current Affairs</h1>
        <p class="page-subtitle">Exam-focused news pulled live from PIB India, DD News, The Hindu (National, International, Economy, Science) &amp; BBC World.</p>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
        <button class="btn-secondary" data-action="copy-ca-wa">${icon('copy')} Copy Digest</button>
        <a class="btn-wa" href="${escapeHtml(WHATSAPP_CHANNEL_URL)}" target="_blank" rel="noopener noreferrer">${icon('whatsapp')} Join Channel</a>
        <button class="btn-primary" data-action="sync-ca">${icon('refresh')} Refresh News</button>
      </div>
    </div>

    <div class="ca-hero-bar">
      <div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px;">
        <span class="live-tag"><span class="live-dot"></span>${data.live ? 'Live' : 'Synced'}</span>
        <span><strong>${formatNumber(data.total)} headlines</strong> &bull; ~${data.reading_minutes || 15} min read${f.exam !== 'all' ? ` &bull; <strong>${escapeHtml(f.exam)}</strong>` : ''}${data.fetched_at ? ` &bull; Updated ${escapeHtml(formatTimeAgo(data.fetched_at))}` : ''}${data.feeds_live ? ` (${data.feeds_live}/${data.feeds_checked} feeds)` : ''}</span>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button class="briefing-sync-btn" data-ca-scope="all" style="${f.scope === 'all' ? 'border-color:#e5b94c;color:#e5b94c;' : ''}">All</button>
        <button class="briefing-sync-btn" data-ca-scope="India" style="${f.scope === 'India' ? 'border-color:#e5b94c;color:#e5b94c;' : ''}">India</button>
        <button class="briefing-sync-btn" data-ca-scope="World" style="${f.scope === 'World' ? 'border-color:#e5b94c;color:#e5b94c;' : ''}">World</button>
      </div>
    </div>

    <div class="pill-tabs">
      ${examTabs.map(([id, label]) => `
        <button class="filter-chip ${f.exam === id ? 'active' : ''}" data-ca-exam="${escapeHtml(id)}">
          ${escapeHtml(label)} ${id !== 'all' && data.exam_counts?.[id] ? `<span class="mono" style="opacity:.75;">${data.exam_counts[id]}</span>` : ''}
        </button>
      `).join('')}
    </div>

    <div class="filter-panel" style="padding:14px 16px;">
      <div class="filter-grid">
        <label class="field">
          <span>Topic</span>
          <select data-ca-filter="topic">
            ${topics.map((t) => `<option value="${escapeHtml(t)}" ${f.topic === t ? 'selected' : ''}>${t === 'all' ? 'All Topics' : escapeHtml(t)}</option>`).join('')}
          </select>
        </label>
        <label class="field">
          <span>Time Window</span>
          <select data-ca-filter="days">
            <option value="1" ${String(f.days) === '1' ? 'selected' : ''}>Today Only</option>
            <option value="2" ${String(f.days) === '2' ? 'selected' : ''}>Today &amp; Yesterday</option>
            <option value="7" ${String(f.days) === '7' ? 'selected' : ''}>Last 7 Days</option>
          </select>
        </label>
        <label class="field">
          <span>Search Headlines</span>
          <input type="search" id="ca-search-input" value="${escapeHtml(f.q || '')}" placeholder="e.g. RBI, ISRO, Summit, Budget…">
        </label>
      </div>
    </div>

    ${items.length
      ? `<div class="ca-grid">
          ${items.map((a) => {
            const isSaved = savedCa.has(a.id);
            const vis = caTopicVisual(a.topic);
            const safeImg = a.image_url ? safeUrl(a.image_url) : '#';
            const hasImg = safeImg && safeImg !== '#';
            return `
              <article class="ca-card">
                <div class="ca-cover ${vis.cls}">
                  <div class="ca-cover-fallback" aria-hidden="true">
                    <div class="ca-cover-fallback-icon">${vis.svg}</div>
                    <span class="ca-cover-fallback-label">${escapeHtml(a.topic)}</span>
                  </div>
                  ${hasImg ? `<img class="ca-cover-img" src="${escapeHtml(safeImg)}" alt="${escapeHtml(a.title)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
                  <div class="ca-cover-scrim"></div>
                  <div class="ca-cover-badges">
                    <div class="ca-cover-pills">
                      <span class="pill ${a.scope === 'World' ? 'pill-gold' : 'pill-open'}">${escapeHtml(a.scope)}</span>
                      <span class="pill pill-muted">${escapeHtml(a.topic)}</span>
                    </div>
                    <button class="bookmark-btn ca-cover-bookmark ${isSaved ? 'saved' : ''}" data-action="bookmark-ca" data-id="${escapeHtml(a.id)}" title="Save for revision" aria-label="Save for revision">${isSaved ? icon('bookmarkFilled') : icon('bookmark')}</button>
                  </div>
                  <span class="ca-cover-source">${escapeHtml(a.source_name)}</span>
                </div>
                <div class="ca-body">
                  <h3 class="ca-title">${escapeHtml(a.title)}</h3>
                  <p class="ca-summary">${escapeHtml(a.summary)}</p>
                  ${a.exam_tip ? `<div class="ca-tip">${escapeHtml(a.exam_tip)}</div>` : ''}
                  <div class="ca-footer">
                    <div style="display:flex; flex-wrap:wrap; gap:5px; align-items:center;">
                      <span class="muted" style="font-size:11.5px;"><span class="mono">${escapeHtml(formatDateShort(a.published_date))}</span>${(a.exam_tags || []).length ? ` &bull; ${escapeHtml(a.exam_tags.slice(0, 2).join(', '))}` : ''}</span>
                    </div>
                    <a class="btn-card-details" href="${escapeHtml(safeUrl(a.article_url))}" target="_blank" rel="noopener noreferrer">Read Source ${icon('external')}</a>
                  </div>
                </div>
              </article>
            `;
          }).join('')}
        </div>`
      : `<div class="surface-panel empty-state"><p>No current affairs fetched for this filter yet. Click <strong>Refresh News</strong> above to pull the latest official India &amp; World headlines.</p><button class="btn-primary" data-action="sync-ca">Refresh News Now</button></div>`
    }
  `;
}

export function renderAiMessage(msg) {
  if (msg.role === 'user') return `<div class="msg user">${escapeHtml(msg.text)}</div>`;
  const jobsHtml = Array.isArray(msg.jobs) && msg.jobs.length
    ? `<div class="ai-job-cards">${msg.jobs.map((j) => {
        const ev = j.evaluation;
        const badge = ev && ev.status !== 'unknown'
          ? `<span class="pill ${ev.status === 'eligible' ? 'pill-open' : ev.status === 'check' ? 'pill-gold' : 'pill-muted'}">${escapeHtml(ev.label)}</span>` : '';
        return `
          <div class="ai-mini-card">
            <div style="display:flex; justify-content:space-between; gap:8px;">
              <span class="ai-mini-title" data-action="open-detail" data-id="${escapeHtml(j.id)}">${escapeHtml(j.org_short)}: ${escapeHtml(j.title)}</span>
              ${badge}
            </div>
            <div class="ai-mini-meta mono">${j.vacancies ? `${formatNumber(j.vacancies)} posts` : 'Official notice'} &bull; ${!j.is_date_verified ? 'Verify date in PDF' : j.is_open ? `Closes ${formatDateShort(j.application_end_date)} (${j.days_to_deadline === 0 ? 'Today' : `${j.days_to_deadline}d`})` : 'Closed'}</div>
            <div style="display:flex; gap:8px; margin-top:2px;">
              <button class="btn-card-details" style="padding:4px 10px;" data-action="open-detail" data-id="${escapeHtml(j.id)}">Details</button>
              <a class="btn-card-apply" style="padding:4px 12px;" href="${escapeHtml(safeUrl(j.apply_url))}" target="_blank" rel="noopener noreferrer">Apply ${icon('external')}</a>
            </div>
          </div>
        `;
      }).join('')}</div>` : '';
  return `<div class="msg bot">${renderMarkdownLite(msg.text)}${jobsHtml}</div>`;
}

export function renderAboutPage() {
  return `
    <article class="legal-doc">
      <div class="page-header">
        <div>
          <div class="section-kicker">About Our Platform</div>
          <h1 class="page-title">About governmentjobupdates</h1>
          <p class="page-subtitle">A free, independent portal helping Indian aspirants track verified government vacancies and daily current affairs in one calm workspace.</p>
        </div>
      </div>

      <div class="surface-panel legal-card">
        <h2>Our Mission</h2>
        <p>Every day, recruitment notifications are scattered across more than a hundred Central Government, State Public Service Commission, Subordinate Board, Police, High Court, PSU, Banking, Railway, Defence, Medical, and Teaching websites. <strong>governmentjobupdates</strong> brings these public notifications together in one fast, clutter-free, universal-English platform so aspirants spend less time hunting links and more time preparing.</p>

        <h2>How We Verify &amp; Update Information</h2>
        <ul>
          <li><strong>Direct Official Portals Only:</strong> We monitor 124 official government and PSU recruitment boards across All India, all 28 States, Delhi, and Jammu &amp; Kashmir.</li>
          <li><strong>Active Vacancies Only:</strong> Our automated collectors filter out results, admit cards, answer keys, closure notices, and expired deadlines. When a closing date is not printed on the source link, we clearly ask applicants to verify it in the official PDF instead of inventing a date.</li>
          <li><strong>Frequent Automated Syncs:</strong> Live India &amp; World Current Affairs refresh every <strong>5 minutes</strong> from PIB India, DD News, The Hindu, and BBC World. Recruitment board listings refresh automatically every <strong>3 hours</strong>.</li>
          <li><strong>Direct Apply Links:</strong> Every <em>Apply Now</em> and <em>Notification PDF</em> button redirects straight to the official recruiting agency portal. We never charge fees or ask for application submissions on our site.</li>
        </ul>

        <h2>Exam-Focused Daily Current Affairs</h2>
        <p>Alongside job alerts, our Daily Current Affairs section organizes headlines into exam-ready tracks for <strong>UPSC CSE, SSC CGL / CHSL, Banking (IBPS / SBI / RBI), RRB Railways, State PSCs, and Defence (CDS / AFCAT / NDA)</strong>, with concise topic tips so candidates can complete a focused 15–20 minute daily revision.</p>

        <h2>Free Forever</h2>
        <p><strong>governmentjobupdates</strong> is free for students and job seekers across India. To keep servers and automated checks running without paywalls, we may display non-intrusive advertising (such as Google AdSense) in compliance with Google Publisher Policies.</p>

        <div class="legal-actions">
          <button class="btn-primary" data-route-go="jobs">Browse Open Vacancies ${icon('arrowRight')}</button>
          <a class="btn-wa" href="${escapeHtml(WHATSAPP_CHANNEL_URL)}" target="_blank" rel="noopener noreferrer">${icon('whatsapp')} Join WhatsApp Channel</a>
          <button class="btn-secondary" data-route-go="contact">Contact Us</button>
        </div>
      </div>
    </article>
  `;
}

export function renderContactPage() {
  return `
    <article class="legal-doc">
      <div class="page-header">
        <div>
          <div class="section-kicker">Feedback &amp; Corrections</div>
          <h1 class="page-title">Contact Us</h1>
          <p class="page-subtitle">Report an expired link, suggest an official government portal, or share feedback about governmentjobupdates.</p>
        </div>
      </div>

      <div class="split-layout">
        <div class="surface-panel legal-card">
          <h2>Send a Message</h2>
          <p class="muted" style="margin-top:-6px;">Use the form below to report a correction, suggest a missing recruitment board, or ask a general question about the website.</p>
          <form id="contact-form" class="legal-form">
            <div class="form-grid">
              <label class="field"><span>Your Name</span><input name="name" required placeholder="e.g. Kiran Kumar"></label>
              <label class="field"><span>Topic</span><select name="topic"><option>Report Expired / Wrong Date</option><option>Suggest Official Govt Portal</option><option>General Feedback</option><option>Privacy / Legal Request</option></select></label>
            </div>
            <label class="field"><span>Job / Page Link (optional)</span><input name="url" type="url" placeholder="https://governmentjobupdates.vercel.app/..."></label>
            <label class="field"><span>Message</span><textarea name="message" rows="5" required placeholder="Share the details so we can review and update quickly…"></textarea></label>
            <div>
              <button class="btn-primary" type="submit">${icon('send')} Submit Feedback</button>
            </div>
          </form>
        </div>

        <aside style="display:flex; flex-direction:column; gap:16px;">
          <div class="surface-panel legal-card">
            <h3>Official Updates Channel</h3>
            <p class="muted">Join our free WhatsApp Channel for instant job notifications and daily Current Affairs digests.</p>
            <a class="btn-wa" href="${escapeHtml(WHATSAPP_CHANNEL_URL)}" target="_blank" rel="noopener noreferrer">${icon('whatsapp')} Join WhatsApp Channel ${icon('external')}</a>
          </div>
          <div class="surface-panel legal-card">
            <h3>Important Notice</h3>
            <p class="muted">We are an independent information portal — <strong>not</strong> a recruiting agency. Please do not send resumes, identity documents, Aadhaar numbers, or application fees through this contact form. Always submit job applications directly on the official government website.</p>
          </div>
        </aside>
      </div>
    </article>
  `;
}

export function renderPrivacyPage() {
  return `
    <article class="legal-doc">
      <div class="page-header">
        <div>
          <div class="section-kicker">Legal &amp; Data Transparency</div>
          <h1 class="page-title">Privacy Policy</h1>
          <p class="page-subtitle">Last updated: January 2027 &bull; Applies to governmentjobupdates.vercel.app</p>
        </div>
      </div>

      <div class="surface-panel legal-card">
        <h2>1. Information We Collect</h2>
        <p><strong>governmentjobupdates</strong> does not require account registration, passwords, or payment details to browse job notifications or Current Affairs. Any personal preferences you configure — such as your saved jobs, saved Current Affairs bookmarks, optional eligibility profile (qualification, age, category, home state), and light/dark theme preference — are stored locally inside your own browser using <code>localStorage</code> and are not sold to third parties.</p>

        <h2>2. Cookies &amp; Third-Party Advertising (Google AdSense)</h2>
        <p>To keep this website free for all aspirants, we may serve advertisements through third-party vendors, including <strong>Google AdSense</strong>.</p>
        <ul>
          <li>Third-party vendors, including Google, use cookies to serve ads based on a user’s prior visits to this website or other websites on the internet.</li>
          <li>Google’s use of advertising cookies enables it and its partners to serve ads to visitors based on their visit to this site and/or other sites on the internet.</li>
          <li>You may opt out of personalized advertising at any time by visiting <a href="https://adssettings.google.com/" target="_blank" rel="noopener noreferrer" class="wa-inline-link" style="margin-top:0;">Google Ads Settings</a> or <a href="https://www.aboutads.info/choices/" target="_blank" rel="noopener noreferrer" class="wa-inline-link" style="margin-top:0;">aboutads.info</a>.</li>
        </ul>

        <h2>3. Log Data &amp; Analytics</h2>
        <p>Like most standard websites, our hosting provider (Vercel) may automatically record basic technical information such as IP address, browser type, referring page, and timestamps strictly for security, performance, and uptime monitoring.</p>

        <h2>4. External Government &amp; News Links</h2>
        <p>Our listings redirect directly to official government recruitment websites, PDFs, and public news publishers (such as PIB India, DD News, The Hindu, and BBC World). We are not responsible for the privacy practices or content of external websites. Please review the respective website’s privacy policy before submitting any personal information.</p>

        <h2>5. Children’s Privacy</h2>
        <p>This website is intended as an educational and career information resource for general audiences and exam aspirants. We do not knowingly collect personally identifiable information from children under 13.</p>

        <h2>6. Changes to This Policy</h2>
        <p>We may update this Privacy Policy periodically as new features or advertising partners are added. Any changes will be reflected on this page with an updated revision date.</p>

        <div class="legal-actions">
          <button class="btn-secondary" data-route-go="disclaimer">Read Disclaimer</button>
          <button class="btn-secondary" data-route-go="contact">Contact Us</button>
        </div>
      </div>
    </article>
  `;
}

export function renderDisclaimerPage() {
  return `
    <article class="legal-doc">
      <div class="page-header">
        <div>
          <div class="section-kicker">Official Affiliation Notice</div>
          <h1 class="page-title">Disclaimer</h1>
          <p class="page-subtitle">Last updated: January 2027 &bull; Important guidance for all applicants</p>
        </div>
      </div>

      <div class="surface-panel legal-card">
        <h2>Not a Government Website</h2>
        <p><strong>governmentjobupdates</strong> (<code>governmentjobupdates.vercel.app</code>) is an <strong>independent, non-government informational platform</strong>. We are <strong>not affiliated with, endorsed by, or representing</strong> the Government of India, any State Government, Union Territory administration, UPSC, SSC, RRB, IBPS, SBI, RBI, any State Public Service Commission, PSU, Defence force, or recruitment board.</p>

        <h2>Accuracy &amp; Verification</h2>
        <p>We make every effort to aggregate active vacancy notices directly from official public portals and keep closing dates accurate by hiding expired entries. However, recruitment boards may publish corrigendums, date extensions, syllabus revisions, or cancellations at any time. <strong>Always verify all details — vacancies, eligibility, age limits, fees, exam dates, and instructions — from the official notification PDF and official recruitment portal before applying or paying any fee.</strong></p>

        <h2>No Recruitment Fees or Intermediaries</h2>
        <p><strong>governmentjobupdates</strong> never conducts recruitment, never collects job application fees, and never guarantees selection. Beware of fraudulent calls, emails, or messages promising government jobs in exchange for money.</p>

        <h2>Current Affairs &amp; News Attribution</h2>
        <p>Headlines and short summaries in the Daily Current Affairs section are aggregated from public RSS feeds (including PIB India, DD News, The Hindu, BBC World, and Google News India) for educational exam-preparation purposes. All trademarks, headlines, images, and original articles belong to their respective publishers, and every card links directly to the original source article.</p>

        <h2>Report a Correction</h2>
        <p>If you notice an outdated notice, incorrect deadline, or broken link, please let us know via our <button class="link-btn" data-route-go="contact" style="font-weight:700;">Contact Us</button> page so we can review and update it promptly.</p>

        <div class="legal-actions">
          <button class="btn-primary" data-route-go="sources">View All 124 Official Sources</button>
          <button class="btn-secondary" data-route-go="privacy">Privacy Policy</button>
        </div>
      </div>
    </article>
  `;
}
