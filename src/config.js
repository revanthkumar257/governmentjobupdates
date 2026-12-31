'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');

function loadDotEnv(filePath = path.join(ROOT_DIR, '.env')) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex === -1) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadDotEnv();

function getTodayIST() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function addDays(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function diffDays(fromIsoDate, toIsoDate) {
  const [fy, fm, fd] = fromIsoDate.split('-').map(Number);
  const [ty, tm, td] = toIsoDate.split('-').map(Number);
  const ms = Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd);
  return Math.round(ms / 86400000);
}

function getNowISTString() {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date()) + ' IST';
}

const isCloud = Boolean(process.env.RENDER || process.env.RAILWAY_ENVIRONMENT || process.env.FLY_APP_NAME || process.env.NODE_ENV === 'production');

const config = {
  ROOT_DIR,
  PUBLIC_DIR: path.join(ROOT_DIR, 'public'),
  PORT: Number(process.env.PORT || 3000),
  HOST: process.env.HOST || (isCloud ? '0.0.0.0' : '127.0.0.1'),
  DB_PATH: path.resolve(ROOT_DIR, process.env.DB_PATH || './data/governmentjobupdates.db'),
  // Strictly disabled by default so fake future-dated demo jobs are NEVER shown publicly!
  SEED_DEMO_DATA: (process.env.SEED_DEMO_DATA || 'false').toLowerCase() === 'true',
  AUTO_SYNC_ENABLED: (process.env.AUTO_SYNC_ENABLED || 'true').toLowerCase() === 'true',
  AUTO_SYNC_INTERVAL_HOURS: Math.max(1, Number(process.env.AUTO_SYNC_INTERVAL_HOURS || 4)),
  AUTO_SYNC_ON_START: (process.env.AUTO_SYNC_ON_START || 'false').toLowerCase() === 'true',
  SYNC_TIMEOUT_MS: Math.max(3000, Number(process.env.SYNC_TIMEOUT_MS || 12000)),
  GEMINI_API_KEY: (process.env.GEMINI_API_KEY || '').trim(),
  GEMINI_MODEL: (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim(),
  FETCH_USER_AGENT: process.env.FETCH_USER_AGENT || 'Mozilla/5.0 (compatible; governmentjobupdates/3.0; +https://governmentjobupdates.onrender.com)',
};

module.exports = {
  config,
  getTodayIST,
  addDays,
  diffDays,
  getNowISTString,
};
