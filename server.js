'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { config, getTodayIST, getNowISTString } = require('./src/config');
const {
  getDb,
  queryJobs,
  getJobById,
  getFilterFacets,
  getStatesDirectory,
  getDashboardSummary,
  getDateWiseFeed,
  queryCurrentAffairs,
  getSources,
  getSyncRuns,
} = require('./src/db');
const { runSync, getSyncState, startScheduler, stopScheduler } = require('./src/collector');
const { syncCurrentAffairs } = require('./src/currentAffairs');
const { handleAssistantQuery, getAssistantStatus } = require('./src/assistant');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...CORS_HEADERS,
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) { reject(Object.assign(new Error('Request body too large'), { statusCode: 413 })); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(Object.assign(new Error('Invalid JSON payload'), { statusCode: 400 })); }
    });
    req.on('error', reject);
  });
}

function isValidHttpUrl(raw) {
  try { const p = new URL(raw); return p.protocol === 'https:' || p.protocol === 'http:'; } catch { return false; }
}

function serveStatic(res, urlPath) {
  let cleanPath = urlPath.split('?')[0];
  try { cleanPath = decodeURIComponent(cleanPath); } catch { res.writeHead(400); res.end('Bad Request'); return; }
  if (cleanPath === '/' || cleanPath === '') cleanPath = '/index.html';
  const publicRoot = path.resolve(config.PUBLIC_DIR);
  const candidate = path.resolve(publicRoot, `.${cleanPath}`);
  if (!candidate.startsWith(publicRoot + path.sep) && candidate !== publicRoot) { res.writeHead(403); res.end('Forbidden'); return; }
  let filePath = candidate;
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    if (!path.extname(cleanPath)) filePath = path.join(publicRoot, 'index.html');
    else { res.writeHead(404); res.end('Not Found'); return; }
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300' });
  fs.createReadStream(filePath).pipe(res);
}

async function handleApi(req, res, url) {
  const method = req.method;
  if (method === 'OPTIONS') {
    res.writeHead(204, CORS_HEADERS);
    res.end();
    return;
  }

  const db = getDb();
  const pathname = url.pathname;

  try {
    if (pathname === '/api/health' && method === 'GET') {
      return sendJson(res, 200, { status: 'ok', app: 'governmentjobupdates', today_ist: getTodayIST(), now_ist: getNowISTString(), seed_demo_data: config.SEED_DEMO_DATA, assistant: getAssistantStatus(), sync: getSyncState() });
    }
    if (pathname === '/api/dashboard' && method === 'GET') {
      return sendJson(res, 200, { ...getDashboardSummary(db), sync: getSyncState(), assistant: getAssistantStatus() });
    }
    if (pathname === '/api/states' && method === 'GET') {
      return sendJson(res, 200, { states: getStatesDirectory(db) });
    }
    if (pathname === '/api/current-affairs' && method === 'GET') {
      const sp = url.searchParams;
      return sendJson(res, 200, queryCurrentAffairs(db, {
        exam: sp.get('exam') || 'all',
        topic: sp.get('topic') || 'all',
        scope: sp.get('scope') || 'all',
        days: sp.get('days') || 7,
        date: sp.get('date') || '',
        q: sp.get('q') || '',
      }));
    }
    if (pathname === '/api/current-affairs/sync' && method === 'POST') {
      return sendJson(res, 200, await syncCurrentAffairs(db));
    }
    if (pathname === '/api/jobs/facets' && method === 'GET') {
      return sendJson(res, 200, getFilterFacets(db));
    }
    if (pathname === '/api/jobs/by-date' && method === 'GET') {
      const sp = url.searchParams;
      return sendJson(res, 200, getDateWiseFeed(db, {
        days: sp.get('days') || 30, q: sp.get('q') || '', category: sp.get('category') || 'all',
        state: sp.get('state') || 'all', qualification: sp.get('qualification') || 'all',
      }));
    }
    if (pathname === '/api/jobs' && method === 'GET') {
      const sp = url.searchParams;
      return sendJson(res, 200, queryJobs(db, {
        q: sp.get('q') || '', qualification: sp.get('qualification') || 'all', category: sp.get('category') || 'all',
        department: sp.get('department') || 'all', state: sp.get('state') || 'all', exactState: sp.get('exactState') || 'all',
        organization: sp.get('organization') || 'all', origin: sp.get('origin') || 'all', dateStatus: sp.get('dateStatus') || 'all',
        date: sp.get('date') || '', dateFrom: sp.get('dateFrom') || '', dateTo: sp.get('dateTo') || '',
        deadline: sp.get('deadline') || '', sort: sp.get('sort') || 'newest', includeClosed: sp.get('includeClosed') || 'false',
        limit: sp.get('limit') || undefined, offset: sp.get('offset') || 0,
      }));
    }
    const jobMatch = pathname.match(/^\/api\/jobs\/([^/]+)$/);
    if (jobMatch && method === 'GET') {
      const job = getJobById(db, decodeURIComponent(jobMatch[1]));
      return job ? sendJson(res, 200, job) : sendJson(res, 404, { error: 'Job notification not found' });
    }
    if (pathname === '/api/assistant' && method === 'POST') {
      const body = await readJsonBody(req);
      const result = await handleAssistantQuery(db, { message: body.message, profile: body.profile || {}, jobId: body.jobId || null });
      return sendJson(res, result.error ? 400 : 200, result);
    }
    if (pathname === '/api/sources' && method === 'GET') {
      return sendJson(res, 200, { sources: getSources(db), sync: getSyncState(), runs: getSyncRuns(db, 15) });
    }
    if (pathname === '/api/sources' && method === 'POST') {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      const shortName = String(body.short_name || name.slice(0, 12)).trim();
      const category = String(body.category || 'Central Govt').trim();
      const state = String(body.state || 'All India').trim();
      const feedUrlInput = String(body.feed_url || '').trim();
      const portalUrlInput = String(body.portal_url || '').trim();
      const portalUrl = portalUrlInput || feedUrlInput;
      const feedUrl = feedUrlInput || portalUrlInput;
      const feedType = body.feed_type === 'rss' ? 'rss' : 'html';
      if (!name || !isValidHttpUrl(portalUrl) || !isValidHttpUrl(feedUrl)) {
        return sendJson(res, 400, { error: 'Please provide a valid source name and http/https URL.' });
      }
      const id = `custom-${crypto.randomBytes(4).toString('hex')}`;
      db.prepare(`
        INSERT INTO sources (
          id, name, short_name, category, state, portal_url, feed_url, feed_type,
          enabled, check_interval_hours, last_checked_at, last_status, last_message,
          items_found_total, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 6, NULL, 'pending', 'Custom source added — ready for sync.', 0, ?)
      `).run(id, name, shortName, category, state, portalUrl, feedUrl, feedType, new Date().toISOString());
      return sendJson(res, 201, { ...db.prepare('SELECT * FROM sources WHERE id = ?').get(id), enabled: true });
    }
    const sourcePatchMatch = pathname.match(/^\/api\/sources\/([^/]+)$/);
    if (sourcePatchMatch && method === 'PATCH') {
      const id = decodeURIComponent(sourcePatchMatch[1]);
      const existing = db.prepare('SELECT * FROM sources WHERE id = ?').get(id);
      if (!existing) return sendJson(res, 404, { error: 'Source not found' });
      const body = await readJsonBody(req);
      const enabled = typeof body.enabled === 'boolean' ? (body.enabled ? 1 : 0) : existing.enabled;
      db.prepare('UPDATE sources SET enabled = ? WHERE id = ?').run(enabled, id);
      return sendJson(res, 200, { ...db.prepare('SELECT * FROM sources WHERE id = ?').get(id), enabled: enabled === 1 });
    }
    if (pathname === '/api/sync' && method === 'POST') {
      const body = await readJsonBody(req);
      const result = await runSync({ reason: 'manual', sourceIds: Array.isArray(body.sourceIds) ? body.sourceIds : null });
      return sendJson(res, result.skipped ? 409 : 200, result);
    }
    return sendJson(res, 404, { error: `Unknown endpoint: ${method} ${pathname}` });
  } catch (err) {
    return sendJson(res, err.statusCode || 500, { error: err.message || 'Internal server error' });
  }
}

function createServer() {
  getDb();
  return http.createServer((req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) handleApi(req, res, url);
    else serveStatic(res, url.pathname);
  });
}

if (require.main === module) {
  const server = createServer();
  startScheduler();
  server.listen(config.PORT, config.HOST, () => {
    console.log(`governmentjobupdates server running at http://${config.HOST}:${config.PORT}`);
    console.log(`IST Date: ${getTodayIST()} | Demo Seed: ${config.SEED_DEMO_DATA} | Auto-sync: ${config.AUTO_SYNC_ENABLED ? `every ${config.AUTO_SYNC_INTERVAL_HOURS}h` : 'disabled'}`);
    console.log(`AI Assistant: ${getAssistantStatus().active_engine}`);
  });
  const shutdown = () => { stopScheduler(); server.close(() => process.exit(0)); };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { createServer };
