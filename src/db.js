'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { config, getTodayIST, addDays, diffDays } = require('./config');
const { buildSeedJobs, SEED_SOURCES } = require('./seed');

let dbInstance = null;

function ensureDir(filePath) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function initDb(customDbPath) {
  const dbPath = customDbPath || config.DB_PATH;
  if (dbPath !== ':memory:') ensureDir(dbPath);

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS sources (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      short_name TEXT NOT NULL,
      category TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'All India',
      portal_url TEXT NOT NULL,
      feed_url TEXT NOT NULL,
      feed_type TEXT NOT NULL DEFAULT 'html',
      enabled INTEGER NOT NULL DEFAULT 1,
      check_interval_hours INTEGER NOT NULL DEFAULT 6,
      last_checked_at TEXT,
      last_status TEXT NOT NULL DEFAULT 'pending',
      last_message TEXT,
      items_found_total INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      dedup_hash TEXT UNIQUE NOT NULL,
      advt_no TEXT NOT NULL,
      title TEXT NOT NULL,
      organization TEXT NOT NULL,
      org_short TEXT NOT NULL,
      department TEXT NOT NULL,
      category TEXT NOT NULL,
      state TEXT NOT NULL,
      vacancies INTEGER,
      vacancy_breakdown_json TEXT,
      qualification_levels_json TEXT NOT NULL,
      qualification_summary TEXT NOT NULL,
      eligibility_details TEXT NOT NULL,
      min_age INTEGER,
      max_age INTEGER,
      age_reference_date TEXT,
      age_relaxation_json TEXT,
      salary_scale TEXT,
      notification_date TEXT,
      application_start_date TEXT,
      application_end_date TEXT,
      fee_last_date TEXT,
      exam_date TEXT,
      fees_json TEXT NOT NULL,
      selection_process_json TEXT NOT NULL,
      exam_details TEXT NOT NULL,
      notification_pdf_url TEXT NOT NULL,
      apply_url TEXT NOT NULL,
      official_website TEXT NOT NULL,
      source_id TEXT,
      data_origin TEXT NOT NULL DEFAULT 'live_official',
      tags_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_jobs_notification_date ON jobs(notification_date DESC);
    CREATE INDEX IF NOT EXISTS idx_jobs_end_date ON jobs(application_end_date ASC);
    CREATE INDEX IF NOT EXISTS idx_jobs_category ON jobs(category);
    CREATE INDEX IF NOT EXISTS idx_jobs_state ON jobs(state);
    CREATE INDEX IF NOT EXISTS idx_jobs_org ON jobs(organization);

    CREATE TABLE IF NOT EXISTS current_affairs (
      id TEXT PRIMARY KEY,
      dedup_hash TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      exam_tip TEXT,
      source_name TEXT NOT NULL,
      article_url TEXT NOT NULL,
      image_url TEXT,
      published_date TEXT NOT NULL,
      published_at TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT 'India',
      topic TEXT NOT NULL,
      exam_tags_json TEXT NOT NULL,
      data_origin TEXT NOT NULL DEFAULT 'live_rss',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_ca_date ON current_affairs(published_date DESC);
    CREATE INDEX IF NOT EXISTS idx_ca_topic ON current_affairs(topic);

    CREATE TABLE IF NOT EXISTS sync_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      reason TEXT NOT NULL,
      status TEXT NOT NULL,
      sources_checked INTEGER NOT NULL DEFAULT 0,
      sources_live INTEGER NOT NULL DEFAULT 0,
      sources_unreachable INTEGER NOT NULL DEFAULT 0,
      new_jobs_added INTEGER NOT NULL DEFAULT 0,
      duplicates_skipped INTEGER NOT NULL DEFAULT 0,
      summary_json TEXT
    );
  `);

  migrateNullableDates(db);
  migrateCaImageUrl(db);
  seedIfNeeded(db);
  return db;
}

function migrateCaImageUrl(db) {
  const cols = db.prepare('PRAGMA table_info(current_affairs)').all();
  if (!cols.some((c) => c.name === 'image_url')) {
    db.exec('ALTER TABLE current_affairs ADD COLUMN image_url TEXT;');
  }
}

// Safely allow NULL application_start_date / application_end_date on upgraded SQLite DBs
function migrateNullableDates(db) {
  const cols = db.prepare('PRAGMA table_info(jobs)').all();
  const endCol = cols.find((c) => c.name === 'application_end_date');
  const pubCol = cols.find((c) => c.name === 'notification_date');
  if ((endCol && endCol.notnull === 1) || (pubCol && pubCol.notnull === 1)) {
    db.exec('ALTER TABLE jobs RENAME TO jobs_old_v3;');
    db.exec(`
      CREATE TABLE jobs (
        id TEXT PRIMARY KEY,
        dedup_hash TEXT UNIQUE NOT NULL,
        advt_no TEXT NOT NULL,
        title TEXT NOT NULL,
        organization TEXT NOT NULL,
        org_short TEXT NOT NULL,
        department TEXT NOT NULL,
        category TEXT NOT NULL,
        state TEXT NOT NULL,
        vacancies INTEGER,
        vacancy_breakdown_json TEXT,
        qualification_levels_json TEXT NOT NULL,
        qualification_summary TEXT NOT NULL,
        eligibility_details TEXT NOT NULL,
        min_age INTEGER,
        max_age INTEGER,
        age_reference_date TEXT,
        age_relaxation_json TEXT,
        salary_scale TEXT,
        notification_date TEXT,
        application_start_date TEXT,
        application_end_date TEXT,
        fee_last_date TEXT,
        exam_date TEXT,
        fees_json TEXT NOT NULL,
        selection_process_json TEXT NOT NULL,
        exam_details TEXT NOT NULL,
        notification_pdf_url TEXT NOT NULL,
        apply_url TEXT NOT NULL,
        official_website TEXT NOT NULL,
        source_id TEXT,
        data_origin TEXT NOT NULL DEFAULT 'live_official',
        tags_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE SET NULL
      );
      INSERT INTO jobs SELECT * FROM jobs_old_v3;
      DROP TABLE jobs_old_v3;
      CREATE INDEX IF NOT EXISTS idx_jobs_notification_date ON jobs(notification_date DESC);
      CREATE INDEX IF NOT EXISTS idx_jobs_end_date ON jobs(application_end_date ASC);
      CREATE INDEX IF NOT EXISTS idx_jobs_category ON jobs(category);
      CREATE INDEX IF NOT EXISTS idx_jobs_state ON jobs(state);
      CREATE INDEX IF NOT EXISTS idx_jobs_org ON jobs(organization);
    `);
  }
}

function getDb() {
  if (!dbInstance) dbInstance = initDb();
  return dbInstance;
}

function setDb(db) { dbInstance = db; }

function safeJsonParse(raw, fallback) {
  if (!raw) return fallback;
  try { return JSON.parse(raw); } catch { return fallback; }
}

function hydrateJob(row, today = getTodayIST()) {
  if (!row) return null;
  const hasVerifiedDeadline = Boolean(row.application_end_date);
  const daysToDeadline = hasVerifiedDeadline ? diffDays(today, row.application_end_date) : null;
  const daysSincePosted = row.notification_date ? diffDays(row.notification_date, today) : null;
  const isExpired = hasVerifiedDeadline && daysToDeadline < 0;

  return {
    id: row.id,
    advt_no: row.advt_no,
    title: row.title,
    organization: row.organization,
    org_short: row.org_short,
    department: row.department,
    category: row.category,
    state: row.state,
    vacancies: row.vacancies,
    vacancy_breakdown: safeJsonParse(row.vacancy_breakdown_json, {}),
    qualification_levels: safeJsonParse(row.qualification_levels_json, []),
    qualification_summary: row.qualification_summary,
    eligibility_details: row.eligibility_details,
    min_age: row.min_age,
    max_age: row.max_age,
    age_reference_date: row.age_reference_date,
    age_relaxation: safeJsonParse(row.age_relaxation_json, {}),
    salary_scale: row.salary_scale,
    notification_date: row.notification_date,
    application_start_date: row.application_start_date,
    application_end_date: row.application_end_date,
    fee_last_date: row.fee_last_date,
    exam_date: row.exam_date,
    fees: safeJsonParse(row.fees_json, {}),
    selection_process: safeJsonParse(row.selection_process_json, []),
    exam_details: row.exam_details,
    notification_pdf_url: row.notification_pdf_url,
    apply_url: row.apply_url,
    official_website: row.official_website,
    source_id: row.source_id,
    data_origin: row.data_origin,
    tags: safeJsonParse(row.tags_json, []),
    created_at: row.created_at,
    updated_at: row.updated_at,
    is_date_verified: hasVerifiedDeadline,
    is_new_today: daysSincePosted === 0,
    is_open: !isExpired,
    is_closing_soon: hasVerifiedDeadline && daysToDeadline >= 0 && daysToDeadline <= 7,
    days_to_deadline: daysToDeadline,
  };
}

function seedIfNeeded(db) {
  const now = new Date().toISOString();
  const insertSource = db.prepare(`
    INSERT OR IGNORE INTO sources (
      id, name, short_name, category, state, portal_url, feed_url, feed_type,
      enabled, check_interval_hours, last_checked_at, last_status, last_message,
      items_found_total, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const s of SEED_SOURCES) {
    insertSource.run(
      s.id, s.name, s.short_name, s.category, s.state, s.portal_url, s.feed_url, s.feed_type,
      s.enabled ? 1 : 0, s.check_interval_hours || 6, null, 'pending',
      'Awaiting live sync check.', 0, now
    );
  }

  // Only remove fake future-dated curated demo rows when SEED_DEMO_DATA is false (default!)
  if (!config.SEED_DEMO_DATA) {
    const deletedDemo = db.prepare("DELETE FROM jobs WHERE data_origin = 'curated'").run();
    if (deletedDemo.changes > 0) {
      console.log(`Removed ${deletedDemo.changes} outdated demo/reference job record(s) to prevent misleading dates.`);
    }
  } else {
    const jobCount = db.prepare('SELECT COUNT(*) AS cnt FROM jobs').get().cnt;
    if (jobCount === 0) {
      for (const j of buildSeedJobs(getTodayIST())) insertJob(db, j, { ignoreDuplicates: true });
    }
  }

  // Clean up any previously scraped junk/expired live notices using our strict filter
  cleanupInvalidLiveJobs(db);
}

function cleanupInvalidLiveJobs(db) {
  // Require lazily to avoid circular dep
  const { isValidActiveNotice } = require('./collector');
  const today = getTodayIST();
  const rows = db.prepare("SELECT id, title, eligibility_details, application_end_date FROM jobs WHERE data_origin = 'live_official'").all();
  const delStmt = db.prepare('DELETE FROM jobs WHERE id = ?');
  let removed = 0;
  for (const r of rows) {
    const expired = r.application_end_date && diffDays(today, r.application_end_date) < 0;
    const valid = isValidActiveNotice(r.title, r.eligibility_details || '', today);
    if (expired || !valid.ok) {
      delStmt.run(r.id);
      removed += 1;
    }
  }
  if (removed > 0) console.log(`Cleaned ${removed} expired/non-vacancy scraped notice(s).`);
}

function insertJob(db, job, { ignoreDuplicates = true } = {}) {
  const now = new Date().toISOString();
  const verb = ignoreDuplicates ? 'INSERT OR IGNORE' : 'INSERT';
  const result = db.prepare(`
    ${verb} INTO jobs (
      id, dedup_hash, advt_no, title, organization, org_short, department,
      category, state, vacancies, vacancy_breakdown_json,
      qualification_levels_json, qualification_summary, eligibility_details,
      min_age, max_age, age_reference_date, age_relaxation_json,
      salary_scale, notification_date, application_start_date, application_end_date,
      fee_last_date, exam_date, fees_json, selection_process_json, exam_details,
      notification_pdf_url, apply_url, official_website, source_id, data_origin,
      tags_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    job.id, job.dedup_hash, job.advt_no, job.title, job.organization, job.org_short, job.department,
    job.category, job.state, job.vacancies ?? null, JSON.stringify(job.vacancy_breakdown || {}),
    JSON.stringify(job.qualification_levels || []), job.qualification_summary, job.eligibility_details,
    job.min_age ?? null, job.max_age ?? null, job.age_reference_date || null, JSON.stringify(job.age_relaxation || {}),
    job.salary_scale || null, job.notification_date, job.application_start_date || null, job.application_end_date || null,
    job.fee_last_date || null, job.exam_date || null, JSON.stringify(job.fees || {}),
    JSON.stringify(job.selection_process || []), job.exam_details, job.notification_pdf_url,
    job.apply_url, job.official_website, job.source_id || null, job.data_origin || 'live_official',
    JSON.stringify(job.tags || []), now, now
  );
  return result.changes > 0;
}

function queryJobs(db, params = {}) {
  const today = getTodayIST();
  const where = [];
  const bindings = [];

  // By default, hide expired jobs whose verified closing date has already passed!
  if (params.includeClosed !== 'true' && params.deadline !== 'closed') {
    where.push('(application_end_date IS NULL OR application_end_date >= ?)');
    bindings.push(today);
  }

  if (params.q) {
    const q = `%${String(params.q).trim().toLowerCase()}%`;
    where.push(`(
      LOWER(title) LIKE ? OR LOWER(organization) LIKE ? OR LOWER(org_short) LIKE ? OR
      LOWER(advt_no) LIKE ? OR LOWER(department) LIKE ? OR LOWER(category) LIKE ? OR
      LOWER(state) LIKE ? OR LOWER(qualification_summary) LIKE ? OR
      LOWER(eligibility_details) LIKE ? OR LOWER(COALESCE(tags_json, '')) LIKE ?
    )`);
    for (let i = 0; i < 10; i++) bindings.push(q);
  }

  if (params.qualification && params.qualification !== 'all') {
    const qual = `%${JSON.stringify(params.qualification).slice(1, -1).toLowerCase()}%`;
    where.push('LOWER(qualification_levels_json) LIKE ?');
    bindings.push(qual);
  }
  if (params.category && params.category !== 'all') { where.push('category = ?'); bindings.push(params.category); }
  if (params.department && params.department !== 'all') { where.push('department = ?'); bindings.push(params.department); }
  if (params.state && params.state !== 'all') { where.push('(state = ? OR state = ?)'); bindings.push(params.state, 'All India'); }
  if (params.exactState && params.exactState !== 'all') { where.push('state = ?'); bindings.push(params.exactState); }
  if (params.organization && params.organization !== 'all') { where.push('(organization = ? OR org_short = ?)'); bindings.push(params.organization, params.organization); }
  if (params.origin && params.origin !== 'all') { where.push('data_origin = ?'); bindings.push(params.origin); }
  if (params.dateStatus === 'verified') { where.push('application_end_date IS NOT NULL'); }
  if (params.dateStatus === 'check_pdf') { where.push('application_end_date IS NULL'); }
  if (params.date) { where.push('notification_date = ?'); bindings.push(params.date); }
  if (params.dateFrom) { where.push('notification_date >= ?'); bindings.push(params.dateFrom); }
  if (params.dateTo) { where.push('notification_date <= ?'); bindings.push(params.dateTo); }

  if (params.deadline) {
    switch (params.deadline) {
      case 'today': where.push('application_end_date = ?'); bindings.push(today); break;
      case '3days': where.push('application_end_date >= ? AND application_end_date <= ?'); bindings.push(today, addDays(today, 3)); break;
      case '7days': where.push('application_end_date >= ? AND application_end_date <= ?'); bindings.push(today, addDays(today, 7)); break;
      case '15days': where.push('application_end_date >= ? AND application_end_date <= ?'); bindings.push(today, addDays(today, 15)); break;
      case '30days': where.push('application_end_date >= ? AND application_end_date <= ?'); bindings.push(today, addDays(today, 30)); break;
      case 'verified_open': where.push('application_end_date IS NOT NULL AND application_end_date >= ?'); bindings.push(today); break;
      case 'closed': where.push('application_end_date IS NOT NULL AND application_end_date < ?'); bindings.push(today); break;
      default: break;
    }
  }

  const orderMap = {
    newest: 'notification_date DESC, CASE WHEN application_end_date IS NOT NULL THEN 0 ELSE 1 END, COALESCE(vacancies, 0) DESC, title ASC',
    deadline: 'CASE WHEN application_end_date IS NOT NULL THEN 0 ELSE 1 END, application_end_date ASC, notification_date DESC',
    vacancies: 'COALESCE(vacancies, 0) DESC, notification_date DESC',
    org: 'organization ASC, notification_date DESC',
  };
  const sortKey = orderMap[params.sort] ? params.sort : 'newest';
  const sql = `SELECT * FROM jobs ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${orderMap[sortKey]}`;
  const jobs = db.prepare(sql).all(...bindings).map((r) => hydrateJob(r, today));

  if (params.limit) {
    const limit = Math.max(1, Math.min(200, Number(params.limit) || 50));
    const offset = Math.max(0, Number(params.offset) || 0);
    return { total: jobs.length, items: jobs.slice(offset, offset + limit) };
  }
  return { total: jobs.length, items: jobs };
}

function getJobById(db, id) {
  return hydrateJob(db.prepare('SELECT * FROM jobs WHERE id = ?').get(id), getTodayIST());
}

function getFilterFacets(db) {
  const rows = db.prepare('SELECT category, department, state, organization, org_short, qualification_levels_json FROM jobs').all();
  const sourceStates = db.prepare('SELECT DISTINCT state FROM sources').all().map((r) => r.state);
  const categories = new Set(['Central Govt', 'PSUs & Engineering', 'State PSC', 'Banking', 'Railways', 'Defence & Police', 'Teaching', 'Medical & Health']);
  const departments = new Set();
  const states = new Set(sourceStates);
  const organizations = new Map();
  const qualifications = new Set(['10th Pass', '12th Pass', 'ITI / Diploma', 'Any Graduate', 'B.Tech / B.E.', 'Science Graduate', 'Commerce / Finance', 'Law (LLB)', 'Medical / Nursing', 'Post Graduate']);

  for (const r of rows) {
    categories.add(r.category);
    departments.add(r.department);
    states.add(r.state);
    organizations.set(r.org_short, r.organization);
    for (const q of safeJsonParse(r.qualification_levels_json, [])) qualifications.add(q);
  }

  return {
    categories: Array.from(categories).sort(),
    departments: Array.from(departments).sort(),
    states: Array.from(states).sort((a, b) => (a === 'All India' ? -1 : b === 'All India' ? 1 : a.localeCompare(b))),
    organizations: Array.from(organizations.entries()).map(([short_name, name]) => ({ short_name, name })).sort((a, b) => a.name.localeCompare(b.name)),
    qualifications: Array.from(qualifications),
  };
}

function getStatesDirectory(db) {
  const today = getTodayIST();
  const sources = db.prepare('SELECT * FROM sources ORDER BY state ASC, short_name ASC').all();
  const jobs = db.prepare('SELECT state, vacancies, application_end_date FROM jobs WHERE application_end_date IS NULL OR application_end_date >= ?').all(today);
  const map = new Map();

  for (const s of sources) {
    if (!map.has(s.state)) map.set(s.state, { state: s.state, boards: [], open_jobs: 0, total_jobs: 0, open_vacancies: 0 });
    map.get(s.state).boards.push({ short_name: s.short_name, name: s.name, portal_url: s.portal_url, last_status: s.last_status });
  }
  for (const j of jobs) {
    if (!map.has(j.state)) map.set(j.state, { state: j.state, boards: [], open_jobs: 0, total_jobs: 0, open_vacancies: 0 });
    const entry = map.get(j.state);
    entry.open_jobs += 1;
    entry.total_jobs += 1;
    entry.open_vacancies += j.vacancies || 0;
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.state === 'All India') return -1;
    if (b.state === 'All India') return 1;
    return b.open_jobs - a.open_jobs || a.state.localeCompare(b.state);
  });
}

function getDashboardSummary(db) {
  const today = getTodayIST();
  const yesterday = addDays(today, -1);
  const weekAgo = addDays(today, -6);
  const in7Days = addDays(today, 7);

  // Sort verified future-deadline open notices first on Overview so users see real open dates!
  const activeJobs = queryJobs(db, { sort: 'deadline' }).items;
  const verifiedOpenJobs = activeJobs.filter((j) => j.is_date_verified && j.is_open);
  const todayJobs = activeJobs.filter((j) => j.notification_date === today);
  const yesterdayJobs = activeJobs.filter((j) => j.notification_date === yesterday);
  const last7DaysJobs = activeJobs.filter((j) => j.notification_date && j.notification_date >= weekAgo && j.notification_date <= today);
  const closingSoonJobs = verifiedOpenJobs.filter((j) => j.application_end_date <= in7Days).sort((a, b) => a.application_end_date.localeCompare(b.application_end_date));

  const byCategory = {};
  const stateCounts = new Map();
  for (const j of activeJobs) {
    byCategory[j.category] = (byCategory[j.category] || 0) + 1;
    if (j.state !== 'All India') stateCounts.set(j.state, (stateCounts.get(j.state) || 0) + 1);
  }

  const sources = db.prepare('SELECT * FROM sources ORDER BY name ASC').all();
  const lastSync = db.prepare('SELECT * FROM sync_runs ORDER BY id DESC LIMIT 1').get() || null;
  const caCount = db.prepare('SELECT COUNT(*) AS cnt FROM current_affairs').get().cnt;
  const caTodayCount = db.prepare('SELECT COUNT(*) AS cnt FROM current_affairs WHERE published_date = ?').get(today).cnt;

  return {
    today,
    yesterday,
    metrics: {
      active_notices: activeJobs.length,
      open_jobs: activeJobs.length,
      verified_deadline_count: verifiedOpenJobs.length,
      today_count: todayJobs.length,
      today_vacancies: todayJobs.reduce((a, j) => a + (j.vacancies || 0), 0),
      yesterday_count: yesterdayJobs.length,
      last_7_days_count: last7DaysJobs.length,
      closing_soon_count: closingSoonJobs.length,
      total_open_vacancies: activeJobs.reduce((a, j) => a + (j.vacancies || 0), 0),
      live_official_count: activeJobs.filter((j) => j.data_origin === 'live_official').length,
      curated_count: activeJobs.filter((j) => j.data_origin !== 'live_official').length,
      sources_enabled: sources.filter((s) => s.enabled === 1).length,
      sources_total: sources.length,
      sources_live: sources.filter((s) => s.last_status === 'live').length,
      states_covered: new Set(sources.map((s) => s.state).filter((s) => s !== 'All India')).size,
      ca_total: caCount,
      ca_today: caTodayCount,
    },
    today_jobs: verifiedOpenJobs.length >= 3 ? verifiedOpenJobs.slice(0, 12) : activeJobs.slice(0, 12),
    closing_soon_jobs: closingSoonJobs.slice(0, 7),
    recent_jobs: activeJobs.filter((j) => !j.is_date_verified || j.days_to_deadline > 7).slice(0, 12),
    by_category: byCategory,
    top_states: Array.from(stateCounts.entries()).map(([state, count]) => ({ state, count })).sort((a, b) => b.count - a.count || a.state.localeCompare(b.state)),
    last_sync: lastSync ? { ...lastSync, summary: safeJsonParse(lastSync.summary_json, []) } : null,
  };
}

function getDateWiseFeed(db, { days = 30, q = '', category = 'all', state = 'all', qualification = 'all' } = {}) {
  const today = getTodayIST();
  const filtered = queryJobs(db, { q, category, state, qualification, sort: 'deadline' }).items;

  const groupsMap = new Map();
  const undated = [];
  for (const job of filtered) {
    if (!job.notification_date) {
      undated.push(job);
      continue;
    }
    if (!groupsMap.has(job.notification_date)) {
      const diff = diffDays(job.notification_date, today);
      const label = diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : job.notification_date;
      groupsMap.set(job.notification_date, { date: job.notification_date, label, count: 0, vacancies: 0, jobs: [] });
    }
    const g = groupsMap.get(job.notification_date);
    g.count += 1;
    g.vacancies += job.vacancies || 0;
    g.jobs.push(job);
  }
  const groups = Array.from(groupsMap.values()).sort((a, b) => b.date.localeCompare(a.date));
  if (undated.length) {
    groups.push({ date: 'undated', label: 'Active Notices (Date Not Listed on Page)', count: undated.length, vacancies: undated.reduce((a, j) => a + (j.vacancies || 0), 0), jobs: undated });
  }
  return { today, total_jobs: filtered.length, groups };
}

function insertCurrentAffair(db, item) {
  const now = new Date().toISOString();
  const res = db.prepare(`
    INSERT OR IGNORE INTO current_affairs (
      id, dedup_hash, title, summary, exam_tip, source_name, article_url, image_url,
      published_date, published_at, scope, topic, exam_tags_json, data_origin, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    item.id, item.dedup_hash, item.title, item.summary, item.exam_tip || null,
    item.source_name, item.article_url, item.image_url || null, item.published_date, item.published_at,
    item.scope || 'India', item.topic, JSON.stringify(item.exam_tags || []),
    item.data_origin || 'live_rss', now
  );
  // Backfill image_url on existing rows when a live re-fetch finds one
  if (res.changes === 0 && item.image_url) {
    db.prepare('UPDATE current_affairs SET image_url = ? WHERE dedup_hash = ? AND (image_url IS NULL OR image_url = \'\')').run(item.image_url, item.dedup_hash);
  }
  return res.changes > 0;
}

function queryCurrentAffairs(db, { exam = 'all', topic = 'all', scope = 'all', days = 7, date = '', q = '' } = {}) {
  const today = getTodayIST();
  const where = [];
  const bindings = [];

  if (date) {
    where.push('published_date = ?');
    bindings.push(date);
  } else if (days && days !== 'all') {
    where.push('published_date >= ?');
    bindings.push(addDays(today, -(Math.max(1, Number(days) || 7) - 1)));
  }

  if (topic && topic !== 'all') { where.push('topic = ?'); bindings.push(topic); }
  if (scope && scope !== 'all') { where.push('scope = ?'); bindings.push(scope); }
  if (exam && exam !== 'all') {
    where.push('LOWER(exam_tags_json) LIKE ?');
    bindings.push(`%${exam.toLowerCase()}%`);
  }
  if (q) {
    const like = `%${String(q).trim().toLowerCase()}%`;
    where.push('(LOWER(title) LIKE ? OR LOWER(summary) LIKE ? OR LOWER(topic) LIKE ? OR LOWER(source_name) LIKE ?)');
    bindings.push(like, like, like, like);
  }

  const rows = db.prepare(`SELECT * FROM current_affairs ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY published_date DESC, published_at DESC`).all(...bindings);
  const items = rows.map((r) => ({ ...r, exam_tags: safeJsonParse(r.exam_tags_json, []) }));
  const totalWords = items.reduce((sum, a) => sum + (`${a.title} ${a.summary} ${a.exam_tip || ''}`).split(/\s+/).length, 0);
  const readingMinutes = Math.max(1, Math.round(totalWords / 150));

  const topicCounts = {};
  const examCounts = {};
  for (const r of db.prepare('SELECT topic, exam_tags_json FROM current_affairs WHERE published_date >= ?').all(addDays(today, -6))) {
    topicCounts[r.topic] = (topicCounts[r.topic] || 0) + 1;
    for (const tag of safeJsonParse(r.exam_tags_json, [])) examCounts[tag] = (examCounts[tag] || 0) + 1;
  }

  return { today, total: items.length, reading_minutes: readingMinutes, topic_counts: topicCounts, exam_counts: examCounts, items };
}

function getSources(db) {
  return db.prepare('SELECT * FROM sources ORDER BY category ASC, state ASC, name ASC').all().map((s) => ({ ...s, enabled: s.enabled === 1 }));
}

function getSyncRuns(db, limit = 15) {
  return db.prepare('SELECT * FROM sync_runs ORDER BY id DESC LIMIT ?').all(limit).map((r) => ({ ...r, summary: safeJsonParse(r.summary_json, []) }));
}

module.exports = {
  initDb,
  getDb,
  setDb,
  hydrateJob,
  insertJob,
  queryJobs,
  getJobById,
  getFilterFacets,
  getStatesDirectory,
  getDashboardSummary,
  getDateWiseFeed,
  insertCurrentAffair,
  queryCurrentAffairs,
  getSources,
  getSyncRuns,
};
