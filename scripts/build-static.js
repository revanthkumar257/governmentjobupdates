'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { config, getTodayIST, getNowISTString } = require('../src/config');
const {
  getDb,
  queryJobs,
  getFilterFacets,
  getStatesDirectory,
  getDashboardSummary,
  queryCurrentAffairs,
  getSources,
  getSyncRuns,
} = require('../src/db');
const { runSync, getSyncState } = require('../src/collector');

const DIST_DIR = path.join(config.ROOT_DIR, 'dist');
const shouldSync = process.argv.includes('--sync');

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(srcPath, dstPath);
    else fs.copyFileSync(srcPath, dstPath);
  }
}

async function main() {
  const db = getDb();

  if (shouldSync) {
    console.log('Running live official source sync across all enabled portals...');
    const syncResult = await runSync({ reason: 'github_actions' });
    console.log(`Sync done: ${syncResult.sources_live}/${syncResult.sources_checked} live, +${syncResult.new_jobs_added} new job(s).`);
  }

  fs.rmSync(DIST_DIR, { recursive: true, force: true });
  fs.mkdirSync(path.join(DIST_DIR, 'data'), { recursive: true });

  // Copy static frontend assets
  copyDir(config.PUBLIC_DIR, DIST_DIR);

  // Ensure relative asset paths work from any subpath
  const indexPath = path.join(DIST_DIR, 'index.html');
  let html = fs.readFileSync(indexPath, 'utf8');
  html = html.replace('href="/css/styles.css"', 'href="./css/styles.css"');
  html = html.replace('src="/js/app.js"', 'src="./js/app.js"');
  fs.writeFileSync(indexPath, html, 'utf8');

  // Create .nojekyll so static hosts serve assets cleanly
  fs.writeFileSync(path.join(DIST_DIR, '.nojekyll'), '', 'utf8');

  // Update sitemap.xml <lastmod> to today's IST date on every scheduled rebuild for Google freshness
  const sitemapPath = path.join(DIST_DIR, 'sitemap.xml');
  if (fs.existsSync(sitemapPath)) {
    const todayIso = getTodayIST();
    let sm = fs.readFileSync(sitemapPath, 'utf8');
    sm = sm.replace(/<\/loc>/g, `</loc>\n    <lastmod>${todayIso}</lastmod>`);
    fs.writeFileSync(sitemapPath, sm, 'utf8');
  }

  // Build initial snapshot JSON (paired with live /api/current-affairs serverless updates on Vercel)
  const dashboard = getDashboardSummary(db);
  const allJobs = queryJobs(db, { sort: 'newest' }).items;
  const snapshot = {
    mode: 'hybrid_live_snapshot',
    generated_at: new Date().toISOString(),
    generated_ist: getNowISTString(),
    today_ist: getTodayIST(),
    dashboard: {
      ...dashboard,
      sync: { ...getSyncState(), next_scheduled_hint: 'Live news (5m) • Jobs auto-sync every 3h' },
      assistant: { gemini_configured: false, active_engine: 'Smart Eligibility Engine (Live)' },
    },
    states: getStatesDirectory(db),
    facets: getFilterFacets(db),
    current_affairs: queryCurrentAffairs(db, { days: 7 }),
    jobs: allJobs,
    sources: getSources(db),
    runs: getSyncRuns(db, 15),
  };

  fs.writeFileSync(
    path.join(DIST_DIR, 'data', 'snapshot.json'),
    JSON.stringify(snapshot),
    'utf8'
  );

  console.log(`Static site built at ${DIST_DIR}`);
  console.log(`Included ${allJobs.length} jobs, ${snapshot.sources.length} sources, ${snapshot.states.length} states/UTs.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
