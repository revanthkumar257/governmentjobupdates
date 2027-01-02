import { api } from './api.js';
import { hydrateStaticIcons, icon } from './icons.js';
import {
  showToast,
  hasActiveProfile,
  escapeHtml,
  copyToClipboard,
  buildJobShareUrl,
  buildJobWhatsAppPost,
  buildDailyJobsWhatsAppPost,
  buildCurrentAffairsWhatsAppPost,
} from './ui.js';
import {
  renderDashboard,
  renderDateWise,
  renderJobsDirectory,
  renderStatesDirectory,
  renderDeadlines,
  renderSaved,
  renderSources,
  renderCurrentAffairs,
  renderAboutPage,
  renderContactPage,
  renderPrivacyPage,
  renderDisclaimerPage,
  renderDetailDrawer,
  renderAiMessage,
} from './renderers.js';

const STORAGE_SAVED = 'gju_saved_ids';
const STORAGE_SAVED_CA = 'gju_saved_ca_ids';
const STORAGE_PROFILE = 'gju_profile';
const STORAGE_THEME = 'gju_theme';

const ALL_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Delhi', 'Goa', 'Gujarat',
  'Haryana', 'Himachal Pradesh', 'Jammu & Kashmir', 'Jharkhand', 'Karnataka',
  'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram',
  'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu',
  'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
];

const state = {
  route: 'dashboard',
  savedIds: new Set(loadJson(STORAGE_SAVED, [])),
  savedCaIds: new Set(loadJson(STORAGE_SAVED_CA, [])),
  profile: loadJson(STORAGE_PROFILE, { qualification: '', age: '', category: 'General', state: 'all', pwbd: false }),
  facets: null,
  dashboard: null,
  selectedDate: 'all',
  deadlineBucket: '7days',
  jobsViewMode: 'cards',
  jobsPageLimit: 18,
  dateGroupLimits: {},
  caFilters: { exam: 'all', topic: 'all', scope: 'all', days: '7', q: '' },
  filters: {
    q: '', qualification: 'all', category: 'all', department: 'all',
    state: 'all', organization: 'all', deadline: 'all', origin: 'all', dateStatus: 'all', sort: 'newest',
  },
  aiMessages: [{
    role: 'bot',
    text: 'Welcome to **governmentjobupdates AI**. Tell me your **qualification, age, category, and state** (e.g., *"I am 25, B.Tech, OBC from Andhra Pradesh"*) and I will match Central, State PSC, and PSU jobs with age-relaxation checks.',
    jobs: [],
  }],
  aiJobContext: null,
  detailJobId: null,
  latestCaData: null,
};

function loadJson(key, fallback) {
  try { const r = localStorage.getItem(key); return r ? JSON.parse(r) : fallback; } catch { return fallback; }
}
function saveJson(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* ignore */ }
}

function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', next);
  saveJson(STORAGE_THEME, next);
  const el = document.getElementById('theme-icon');
  if (el) el.innerHTML = icon(next === 'dark' ? 'sun' : 'moon');
}

function updateBadges() {
  document.getElementById('nav-saved-badge').textContent = String(state.savedIds.size);
  document.getElementById('profile-active-dot').classList.toggle('hidden', !hasActiveProfile(state.profile));
  if (state.dashboard?.metrics) {
    document.getElementById('nav-today-badge').textContent = String(state.dashboard.metrics.today_count);
    document.getElementById('nav-urgent-badge').textContent = String(state.dashboard.metrics.closing_soon_count);
  }
  const aiLabel = document.getElementById('ai-engine-label');
  if (aiLabel && state.dashboard?.assistant?.active_engine) aiLabel.textContent = state.dashboard.assistant.active_engine;
}

function setActiveNav(route) {
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.route === route);
  });
  const titles = {
    dashboard: 'governmentjobupdates — Daily Indian Central, State, PSU Jobs & Current Affairs',
    'by-date': 'Daily Notification Feed — governmentjobupdates',
    jobs: 'All Open Government Vacancies — governmentjobupdates',
    'current-affairs': 'Daily Current Affairs (India & World) — governmentjobupdates',
    states: 'All 28 States & Central Boards — governmentjobupdates',
    deadlines: 'Upcoming Application Deadlines — governmentjobupdates',
    saved: 'Saved Vacancies — governmentjobupdates',
    sources: 'Official Recruitment Sources (124 Portals) — governmentjobupdates',
    about: 'About Us — governmentjobupdates',
    contact: 'Contact Us — governmentjobupdates',
    privacy: 'Privacy Policy — governmentjobupdates',
    disclaimer: 'Disclaimer — governmentjobupdates',
  };
  document.title = titles[route] || titles.dashboard;
}

async function ensureFacets() {
  if (!state.facets) state.facets = await api.getFacets();
  return state.facets;
}

function syncSearchClearBtn() {
  const input = document.getElementById('global-search');
  const clearBtn = document.getElementById('search-clear');
  if (!input || !clearBtn) return;
  clearBtn.classList.toggle('hidden', !input.value.trim());
}

async function renderCurrentRoute() {
  const root = document.getElementById('view-root');
  setActiveNav(state.route);
  root.innerHTML = `<div class="loading-state"><div class="spinner"></div><p>Loading…</p></div>`;

  try {
    if (state.route === 'dashboard') {
      state.dashboard = await api.getDashboard();
      updateBadges();
      root.innerHTML = renderDashboard(state.dashboard, state);
      // Silently fetch live Current Affairs count so the Overview card updates dynamically
      api.getMode().then((mode) => {
        if (mode !== 'live_api') refreshLiveBriefingCounter();
      }).catch(() => {});
    } else if (state.route === 'by-date') {
      // Independent Daily Feed — does NOT inherit All Jobs filters!
      const data = await api.getJobsByDate({ days: 30 });
      root.innerHTML = renderDateWise(data, state);
      const jump = document.getElementById('date-jump-input');
      if (jump) jump.addEventListener('change', (e) => { state.selectedDate = e.target.value || 'all'; renderCurrentRoute(); });
    } else if (state.route === 'current-affairs') {
      const data = await api.getCurrentAffairs(state.caFilters);
      state.latestCaData = data;
      root.innerHTML = renderCurrentAffairs(data, state);
      let caTimer;
      const caInput = document.getElementById('ca-search-input');
      if (caInput) {
        caInput.addEventListener('input', (e) => {
          clearTimeout(caTimer);
          caTimer = setTimeout(() => { state.caFilters.q = e.target.value.trim(); renderCurrentRoute(); }, 250);
        });
      }
    } else if (state.route === 'jobs') {
      const [facets, result] = await Promise.all([ensureFacets(), api.getJobs(state.filters)]);
      root.innerHTML = renderJobsDirectory(result, facets, state);
    } else if (state.route === 'states') {
      const data = await api.getStates();
      root.innerHTML = renderStatesDirectory(data);
      const sInput = document.getElementById('state-filter-input');
      if (sInput) {
        sInput.addEventListener('input', (e) => {
          const term = e.target.value.trim().toLowerCase();
          document.querySelectorAll('#states-grid .state-card').forEach((card) => {
            card.classList.toggle('hidden', term && !card.dataset.stateName.includes(term));
          });
        });
      }
    } else if (state.route === 'deadlines') {
      const result = await api.getJobs({ deadline: state.deadlineBucket, sort: 'deadline' });
      root.innerHTML = renderDeadlines(result, state);
    } else if (state.route === 'saved') {
      const all = await api.getJobs({ sort: 'deadline' });
      root.innerHTML = renderSaved(all.items.filter((j) => state.savedIds.has(j.id)), state);
    } else if (state.route === 'sources') {
      const data = await api.getSources();
      root.innerHTML = renderSources(data);
      document.getElementById('add-source-form')?.addEventListener('submit', handleAddSource);
    } else if (state.route === 'about') {
      root.innerHTML = renderAboutPage();
    } else if (state.route === 'contact') {
      root.innerHTML = renderContactPage();
      document.getElementById('contact-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        e.target.reset();
        showToast('Thank you! Your feedback note has been saved for review.');
      });
    } else if (state.route === 'privacy') {
      root.innerHTML = renderPrivacyPage();
    } else if (state.route === 'disclaimer') {
      root.innerHTML = renderDisclaimerPage();
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  } catch (err) {
    root.innerHTML = `<div class="surface-panel empty-state"><p>Failed to load: ${escapeHtml(err.message)}</p><button class="btn-primary" data-route-go="dashboard">Retry</button></div>`;
  }
}

function navigate(route) {
  state.route = route;
  window.location.hash = `#/${route}`;
  document.getElementById('mobile-nav')?.classList.add('hidden');
  renderCurrentRoute();
}

async function openDetailDrawer(jobId, { syncUrl = true } = {}) {
  state.detailJobId = jobId;
  if (syncUrl) {
    const url = new URL(window.location.href);
    url.searchParams.set('job', jobId);
    window.history.replaceState({}, '', url.pathname + url.search + url.hash);
  }
  document.getElementById('detail-overlay').classList.remove('hidden');
  document.getElementById('detail-drawer').classList.remove('hidden');
  const content = document.getElementById('detail-content');
  content.innerHTML = `<div class="loading-state"><div class="spinner"></div><p>Loading notification…</p></div>`;
  try {
    const job = await api.getJobById(jobId);
    content.innerHTML = renderDetailDrawer(job, state);
  } catch (err) {
    content.innerHTML = `<div class="empty-state"><p>${escapeHtml(err.message)}</p><button class="btn-secondary" data-action="close-detail">Close</button></div>`;
  }
}

function closeDetailDrawer() {
  state.detailJobId = null;
  const url = new URL(window.location.href);
  if (url.searchParams.has('job')) {
    url.searchParams.delete('job');
    window.history.replaceState({}, '', url.pathname + url.search + url.hash);
  }
  document.getElementById('detail-overlay').classList.add('hidden');
  document.getElementById('detail-drawer').classList.add('hidden');
}

function renderAiConversation() {
  const container = document.getElementById('ai-messages');
  container.innerHTML = state.aiMessages.map(renderAiMessage).join('');
  container.scrollTop = container.scrollHeight;
  const ctx = document.getElementById('ai-context-bar');
  if (state.aiJobContext) {
    ctx.classList.remove('hidden');
    ctx.innerHTML = `<span>Asking about: ${escapeHtml(state.aiJobContext.org_short)}</span><button class="btn-ghost" data-action="clear-ai-context" style="padding:2px 6px;font-size:11px;">Clear</button>`;
  } else {
    ctx.classList.add('hidden');
    ctx.innerHTML = '';
  }
}

function openAiDrawer(jobContext = null) {
  state.aiJobContext = jobContext;
  document.getElementById('ai-overlay').classList.remove('hidden');
  document.getElementById('ai-drawer').classList.remove('hidden');
  renderAiConversation();
  setTimeout(() => document.getElementById('ai-input')?.focus(), 80);
}

function closeAiDrawer() {
  document.getElementById('ai-overlay').classList.add('hidden');
  document.getElementById('ai-drawer').classList.add('hidden');
}

async function sendAiPrompt(text) {
  const message = String(text || '').trim();
  if (!message) return;
  state.aiMessages.push({ role: 'user', text: message });
  renderAiConversation();
  const input = document.getElementById('ai-input');
  if (input) input.value = '';
  try {
    const res = await api.askAssistant({ message, profile: state.profile, jobId: state.aiJobContext?.id || null });
    if (res.model) document.getElementById('ai-engine-label').textContent = res.model;
    state.aiMessages.push({ role: 'bot', text: res.reply, jobs: res.jobs || [] });
  } catch (err) {
    state.aiMessages.push({ role: 'bot', text: `Error: ${err.message}`, jobs: [] });
  }
  renderAiConversation();
}

function populateProfileStates() {
  const sel = document.getElementById('prof-state');
  if (!sel || sel.options.length > 1) return;
  for (const st of ALL_STATES) {
    const opt = document.createElement('option');
    opt.value = st;
    opt.textContent = st;
    sel.appendChild(opt);
  }
}

function openProfileModal() {
  populateProfileStates();
  document.getElementById('prof-qualification').value = state.profile.qualification || '';
  document.getElementById('prof-age').value = state.profile.age || '';
  document.getElementById('prof-category').value = state.profile.category || 'General';
  document.getElementById('prof-state').value = state.profile.state || 'all';
  document.getElementById('prof-pwbd').checked = Boolean(state.profile.pwbd);
  document.getElementById('profile-modal-overlay').classList.remove('hidden');
}

function closeProfileModal() {
  document.getElementById('profile-modal-overlay').classList.add('hidden');
}

async function refreshLiveBriefingCounter() {
  try {
    const liveCa = await api.getCurrentAffairs({ days: 7 });
    if (!liveCa || !liveCa.live) return;
    const numEl = document.getElementById('briefing-ca-num');
    const lblEl = document.getElementById('briefing-ca-label');
    const hintEl = document.getElementById('briefing-live-hint');
    if (numEl) numEl.textContent = String(liveCa.today_count || liveCa.total || 0);
    if (lblEl) lblEl.textContent = `Current Affairs (${liveCa.week_count || liveCa.total || 0} this week)`;
    if (hintEl) hintEl.innerHTML = `<span class="live-tag"><span class="live-dot"></span>Live</span> News ${liveCa.feeds_live}/${liveCa.feeds_checked} feeds &bull; Jobs (3h)`;
  } catch {
    // Keep snapshot value quietly on failure
  }
}

async function handleRunSync() {
  showToast('Checking live news feeds & latest official vacancies…');
  try {
    const res = await api.triggerSync();
    if (res.static_refreshed) {
      const caPart = res.live_ca_refreshed
        ? `Live news updated (${res.ca_live_feeds} feeds, ${res.ca_total} headlines)`
        : 'News loaded';
      const jobPart = res.render_live
        ? `${res.active_notices} live notices`
        : `${res.active_notices} active notices (auto-syncs every 3h)`;
      showToast(`${caPart} • ${jobPart}.`);
    } else if (res.skipped) {
      showToast('A sync is already running.');
    } else if (res.sources_live === 0) {
      showToast(`Checked ${res.sources_checked} portals: none reachable from this network.`);
    } else {
      showToast(`Sync complete: ${res.sources_live}/${res.sources_checked} live, +${res.new_jobs_added} new job(s).`);
    }
    state.facets = null;
    await renderCurrentRoute();
  } catch (err) {
    showToast(`Sync unavailable: ${err.message}`);
  }
}

async function handleAddSource(e) {
  e.preventDefault();
  const fd = new FormData(e.target);
  try {
    await api.addSource({
      name: fd.get('name'), short_name: fd.get('short_name'), category: fd.get('category'),
      state: fd.get('state') || 'All India', feed_url: fd.get('feed_url'), feed_type: fd.get('feed_type'),
    });
    showToast('Official source added.');
    renderCurrentRoute();
  } catch (err) { showToast(err.message); }
}

function toggleBookmark(id) {
  if (state.savedIds.has(id)) { state.savedIds.delete(id); showToast('Removed from Saved Jobs.'); }
  else { state.savedIds.add(id); showToast('Saved to your watchlist.'); }
  saveJson(STORAGE_SAVED, Array.from(state.savedIds));
  updateBadges();
  renderCurrentRoute();
  if (state.detailJobId === id) openDetailDrawer(id);
}

function openSearchModal() {
  document.getElementById('search-modal-overlay').classList.remove('hidden');
  const input = document.getElementById('global-search');
  input.value = state.filters.q || '';
  syncSearchClearBtn();
  updateSearchPreview(input.value);
  setTimeout(() => input.focus(), 50);
}

function closeSearchModal() {
  document.getElementById('search-modal-overlay').classList.add('hidden');
}

async function updateSearchPreview(rawQuery) {
  const preview = document.getElementById('search-preview');
  const q = String(rawQuery || '').trim();
  if (!preview) return;
  if (!q) {
    preview.innerHTML = `<div style="padding:18px; text-align:center;" class="muted">Type a keyword (exam, PSU, state, qualification) and press <strong>Enter</strong> to view all matching vacancies.</div>`;
    return;
  }
  try {
    const res = await api.getJobs({ q, limit: 6 });
    if (!res.items.length) {
      preview.innerHTML = `<div style="padding:18px; text-align:center;" class="muted">No vacancies matching “${escapeHtml(q)}”.</div>`;
      return;
    }
    preview.innerHTML = res.items.map((j) => `
      <div class="search-preview-item" data-search-pick="${escapeHtml(j.id)}">
        <div style="min-width:0; flex:1;">
          <div style="font-weight:600; font-size:13.5px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(j.org_short)} — ${escapeHtml(j.title)}</div>
          <div class="muted" style="font-size:11.5px;">${escapeHtml(j.category)} &bull; ${escapeHtml(j.state)}</div>
        </div>
        <span class="pill ${j.is_open ? (j.is_date_verified ? 'pill-open' : 'pill-live') : 'pill-muted'}">${!j.is_date_verified ? 'See PDF' : j.is_open ? (j.days_to_deadline === 0 ? 'Today' : `${j.days_to_deadline}d left`) : 'Closed'}</span>
      </div>
    `).join('') + (res.total > 6 ? `<div style="padding:10px 16px; text-align:center; border-top:1px solid var(--border);"><button class="link-btn" type="button" data-search-commit="1">View all ${res.total} matching results →</button></div>` : '');
  } catch {
    preview.innerHTML = '';
  }
}

function wireEvents() {
  hydrateStaticIcons();

  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.route));
  });

  document.getElementById('mobile-menu-btn').addEventListener('click', () => {
    document.getElementById('mobile-nav').classList.toggle('hidden');
  });

  document.getElementById('theme-toggle').addEventListener('click', () => {
    applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
  });

  let searchTimer;
  const searchInput = document.getElementById('global-search');
  document.getElementById('open-search-btn').addEventListener('click', openSearchModal);
  document.getElementById('close-search-btn').addEventListener('click', closeSearchModal);
  document.getElementById('search-modal-overlay').addEventListener('click', (e) => {
    if (e.target.id === 'search-modal-overlay') closeSearchModal();
  });

  searchInput.addEventListener('input', (e) => {
    syncSearchClearBtn();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => updateSearchPreview(e.target.value), 160);
  });

  document.getElementById('search-modal-form').addEventListener('submit', (e) => {
    e.preventDefault();
    state.filters.q = searchInput.value.trim();
    state.jobsPageLimit = 18;
    closeSearchModal();
    navigate('jobs');
  });

  document.getElementById('search-clear').addEventListener('click', () => {
    searchInput.value = '';
    state.filters.q = '';
    syncSearchClearBtn();
    updateSearchPreview('');
  });

  document.addEventListener('keydown', (e) => {
    if ((e.key === '/' || (e.key === 'k' && (e.ctrlKey || e.metaKey))) && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') {
      e.preventDefault();
      openSearchModal();
    } else if (e.key === 'Escape') {
      closeSearchModal();
      closeDetailDrawer();
      closeAiDrawer();
      closeProfileModal();
    }
  });

  document.getElementById('open-ai-btn').addEventListener('click', () => openAiDrawer(null));
  document.getElementById('close-ai-btn').addEventListener('click', closeAiDrawer);
  document.getElementById('ai-overlay').addEventListener('click', closeAiDrawer);
  document.getElementById('detail-overlay').addEventListener('click', closeDetailDrawer);

  document.getElementById('open-profile-btn').addEventListener('click', openProfileModal);
  document.getElementById('close-profile-btn').addEventListener('click', closeProfileModal);
  document.getElementById('profile-modal-overlay').addEventListener('click', (e) => { if (e.target.id === 'profile-modal-overlay') closeProfileModal(); });
  document.getElementById('profile-form').addEventListener('submit', (e) => {
    e.preventDefault();
    state.profile = {
      qualification: document.getElementById('prof-qualification').value,
      age: document.getElementById('prof-age').value ? Number(document.getElementById('prof-age').value) : '',
      category: document.getElementById('prof-category').value,
      state: document.getElementById('prof-state').value,
      pwbd: document.getElementById('prof-pwbd').checked,
    };
    saveJson(STORAGE_PROFILE, state.profile);
    updateBadges();
    closeProfileModal();
    showToast('Profile saved — eligibility badges updated.');
    renderCurrentRoute();
  });
  document.getElementById('clear-profile-btn').addEventListener('click', () => {
    state.profile = { qualification: '', age: '', category: 'General', state: 'all', pwbd: false };
    saveJson(STORAGE_PROFILE, state.profile);
    updateBadges();
    closeProfileModal();
    showToast('Profile cleared.');
    renderCurrentRoute();
  });

  document.getElementById('ai-quick-prompts').addEventListener('click', (e) => {
    const chip = e.target.closest('.prompt-chip');
    if (chip) sendAiPrompt(chip.dataset.prompt);
  });
  document.getElementById('ai-form').addEventListener('submit', (e) => {
    e.preventDefault();
    sendAiPrompt(document.getElementById('ai-input').value);
  });

  document.body.addEventListener('click', async (e) => {
    const seeToday = e.target.closest('[data-see-today]');
    if (seeToday) {
      e.preventDefault();
      state.selectedDate = seeToday.dataset.seeToday;
      state.dateGroupLimits = {};
      navigate('by-date');
      return;
    }

    const loadMoreDate = e.target.closest('[data-load-more-date]');
    if (loadMoreDate) {
      const dt = loadMoreDate.dataset.loadMoreDate;
      state.dateGroupLimits[dt] = (state.dateGroupLimits[dt] || 12) + 24;
      renderCurrentRoute();
      return;
    }

    const showAllDate = e.target.closest('[data-show-all-date]');
    if (showAllDate) {
      state.dateGroupLimits[showAllDate.dataset.showAllDate] = 9999;
      renderCurrentRoute();
      return;
    }

    const quickSearch = e.target.closest('[data-quick-search]');
    if (quickSearch) {
      searchInput.value = quickSearch.dataset.quickSearch;
      syncSearchClearBtn();
      state.filters.q = quickSearch.dataset.quickSearch;
      state.jobsPageLimit = 18;
      closeSearchModal();
      navigate('jobs');
      return;
    }

    const searchPick = e.target.closest('[data-search-pick]');
    if (searchPick) {
      closeSearchModal();
      openDetailDrawer(searchPick.dataset.searchPick);
      return;
    }

    const searchCommit = e.target.closest('[data-search-commit]');
    if (searchCommit) {
      state.filters.q = searchInput.value.trim();
      state.jobsPageLimit = 18;
      closeSearchModal();
      navigate('jobs');
      return;
    }

    const clearChip = e.target.closest('[data-clear-filter]');
    if (clearChip) {
      const k = clearChip.dataset.clearFilter;
      state.filters[k] = k === 'q' ? '' : 'all';
      if (k === 'q') { searchInput.value = ''; syncSearchClearBtn(); }
      state.jobsPageLimit = 18;
      renderCurrentRoute();
      return;
    }

    const routeEl = e.target.closest('[data-route-go]');
    if (routeEl) { e.preventDefault(); navigate(routeEl.dataset.routeGo); return; }

    const quickCat = e.target.closest('[data-quick-cat]');
    if (quickCat) { state.filters.category = quickCat.dataset.quickCat; navigate('jobs'); return; }

    const quickState = e.target.closest('[data-quick-state]');
    if (quickState) { state.filters.state = quickState.dataset.quickState; navigate('jobs'); return; }

    const dateChip = e.target.closest('[data-select-date]');
    if (dateChip) { state.selectedDate = dateChip.dataset.selectDate; renderCurrentRoute(); return; }

    const bucketChip = e.target.closest('[data-deadline-bucket]');
    if (bucketChip) { state.deadlineBucket = bucketChip.dataset.deadlineBucket; renderCurrentRoute(); return; }

    const viewBtn = e.target.closest('[data-set-view]');
    if (viewBtn) { state.jobsViewMode = viewBtn.dataset.setView; renderCurrentRoute(); return; }

    const caExam = e.target.closest('[data-ca-exam]');
    if (caExam) { state.caFilters.exam = caExam.dataset.caExam; renderCurrentRoute(); return; }

    const caScope = e.target.closest('[data-ca-scope]');
    if (caScope) { state.caFilters.scope = caScope.dataset.caScope; renderCurrentRoute(); return; }

    const actionEl = e.target.closest('[data-action]');
    if (!actionEl) return;
    const action = actionEl.dataset.action;

    if (action === 'sync-ca') {
      showToast('Fetching live India & World headlines…');
      try {
        const res = await api.syncCurrentAffairs();
        if (res.live_refreshed) {
          showToast(`Live news refreshed: ${res.feeds_live}/${res.feeds_checked} feeds active (${res.total} headlines).`);
        } else if (res.static_refreshed) {
          showToast(`Latest headlines loaded (${res.total} articles). Auto-updates every 5 min.`);
        } else {
          showToast(`News updated: ${res.feeds_live}/${res.feeds_checked} feeds live, +${res.added} new article(s).`);
        }
        renderCurrentRoute();
      } catch (err) { showToast(err.message); }
      return;
    }
    if (action === 'bookmark-ca') {
      const id = actionEl.dataset.id;
      if (state.savedCaIds.has(id)) { state.savedCaIds.delete(id); showToast('Removed from revision bookmarks.'); }
      else { state.savedCaIds.add(id); showToast('Saved for exam revision.'); }
      saveJson(STORAGE_SAVED_CA, Array.from(state.savedCaIds));
      renderCurrentRoute();
      return;
    }
    if (action === 'open-detail') openDetailDrawer(actionEl.dataset.id);
    else if (action === 'close-detail') closeDetailDrawer();
    else if (action === 'copy-wa-post') {
      try {
        const job = await api.getJobById(actionEl.dataset.id);
        await copyToClipboard(buildJobWhatsAppPost(job));
        showToast('WhatsApp channel post copied! Paste it into your channel.');
      } catch (err) { showToast(err.message); }
    } else if (action === 'copy-job-link') {
      await copyToClipboard(buildJobShareUrl(actionEl.dataset.id));
      showToast('Direct job link copied!');
    } else if (action === 'copy-daily-wa') {
      const dash = state.dashboard || await api.getDashboard();
      await copyToClipboard(buildDailyJobsWhatsAppPost(dash));
      showToast('Today’s top 5 jobs post copied! Paste into your WhatsApp Channel.');
    } else if (action === 'copy-ca-wa') {
      const ca = state.latestCaData || await api.getCurrentAffairs({ days: 7 });
      await copyToClipboard(buildCurrentAffairsWhatsAppPost(ca.items || [], ca.today || ''));
      showToast('Daily Current Affairs digest copied for WhatsApp Channel!');
    }
    else if (action === 'bookmark') toggleBookmark(actionEl.dataset.id);
    else if (action === 'open-ai') openAiDrawer(null);
    else if (action === 'ask-about-job') {
      try {
        const job = await api.getJobById(actionEl.dataset.id);
        openAiDrawer(job);
        sendAiPrompt(`Explain eligibility, age relaxation, fees, and selection process for ${job.org_short} ${job.title}`);
      } catch (err) { showToast(err.message); }
    } else if (action === 'clear-ai-context') { state.aiJobContext = null; renderAiConversation(); }
    else if (action === 'open-profile') openProfileModal();
    else if (action === 'run-sync') handleRunSync();
    else if (action === 'load-more-jobs') { state.jobsPageLimit = (state.jobsPageLimit || 18) + 24; renderCurrentRoute(); }
    else if (action === 'reset-filters') {
      state.filters = { q: '', qualification: 'all', category: 'all', department: 'all', state: 'all', organization: 'all', deadline: 'all', origin: 'all', dateStatus: 'all', sort: 'newest' };
      state.jobsPageLimit = 18;
      searchInput.value = '';
      syncSearchClearBtn();
      renderCurrentRoute();
    } else if (action === 'clear-saved') {
      state.savedIds.clear();
      saveJson(STORAGE_SAVED, []);
      updateBadges();
      renderCurrentRoute();
      showToast('Saved jobs cleared.');
    }
  });

  document.body.addEventListener('change', async (e) => {
    const caFilter = e.target.closest('[data-ca-filter]');
    if (caFilter) { state.caFilters[caFilter.dataset.caFilter] = caFilter.value; renderCurrentRoute(); return; }

    const filterEl = e.target.closest('[data-filter]');
    if (filterEl) { state.filters[filterEl.dataset.filter] = filterEl.value; renderCurrentRoute(); return; }

    const toggleEl = e.target.closest('[data-action="toggle-source"]');
    if (toggleEl) {
      try { await api.toggleSource(toggleEl.dataset.id, toggleEl.checked); showToast(`Source ${toggleEl.checked ? 'enabled' : 'paused'}.`); }
      catch (err) { showToast(err.message); toggleEl.checked = !toggleEl.checked; }
    }
  });

  window.addEventListener('hashchange', () => {
    const route = window.location.hash.replace(/^#\/?/, '') || 'dashboard';
    if (['dashboard', 'by-date', 'jobs', 'current-affairs', 'states', 'deadlines', 'saved', 'sources', 'about', 'contact', 'privacy', 'disclaimer'].includes(route) && route !== state.route) {
      state.route = route;
      renderCurrentRoute();
    }
  });
}

function startLiveAutoRefresh() {
  // Keep Current Affairs and Overview counters fresh every 5 minutes while tab is visible
  setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    if (document.activeElement?.id === 'ca-search-input') return;
    if (state.route === 'current-affairs') {
      renderCurrentRoute();
    } else if (state.route === 'dashboard') {
      api.getMode().then((mode) => {
        if (mode !== 'live_api') refreshLiveBriefingCounter();
      }).catch(() => {});
    }
  }, 5 * 60 * 1000);
}

function init() {
  applyTheme(loadJson(STORAGE_THEME, 'light'));
  wireEvents();
  const initialHash = window.location.hash.replace(/^#\/?/, '');
  if (['dashboard', 'by-date', 'jobs', 'current-affairs', 'states', 'deadlines', 'saved', 'sources', 'about', 'contact', 'privacy', 'disclaimer'].includes(initialHash)) state.route = initialHash;
  renderCurrentRoute().then(() => {
    const sharedJobId = new URLSearchParams(window.location.search).get('job');
    if (sharedJobId) openDetailDrawer(sharedJobId, { syncUrl: false });
  });
  startLiveAutoRefresh();
}

init();
