#!/usr/bin/env node
/**
 * Switch the active .env between LOCAL Supabase (Docker sandbox) and CLOUD.
 *
 *   node scripts/switch-env.js local   → overlay .env.local-supabase onto .env
 *   node scripts/switch-env.js cloud   → put the cloud keys back from .env.cloud
 *
 * Design (see issue #121):
 *  - `.env.cloud` is a gitignored, full-file backup of your REAL cloud creds.
 *    It is created ONCE, on the first `local` switch, by copying the current
 *    `.env` (which holds cloud) before anything is overwritten. It is the
 *    durable source of truth for restoring cloud — never clobbered.
 *  - `.env.local-supabase` is a COMMITTED fragment of demo/local backend vars.
 *    Switching to local OVERLAYS those keys onto your current `.env`, so
 *    machine-specific vars (GH_TOKEN, git identity, author info, UID/GID) are
 *    preserved across switches.
 *  - Switching back to cloud undoes only that overlay: the keys named in
 *    `.env.local-supabase` come back from `.env.cloud`, and every other line of
 *    `.env` stays as it is, so nothing added or changed while local is lost
 *    (#1630). To change such a value, edit `.env`, not the backup.
 *
 * No secrets are read or printed. Pure file I/O.
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const ENV = path.join(ROOT, '.env');
const ENV_CLOUD = path.join(ROOT, '.env.cloud');
const ENV_LOCAL = path.join(ROOT, '.env.local-supabase');

const APPENDED_HEADER = '# --- added by `pnpm run use:local` (issue #121) ---';

function die(msg) {
  console.error(`✗ ${msg}`);
  process.exit(1);
}

/**
 * Parse a dotenv file into an ordered list of lines, classifying each as a
 * KEY=value assignment or a passthrough (comment/blank). Preserves order and
 * formatting so an overlaid file stays human-readable.
 */
function readLines(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n');
}

/**
 * Overlay `fragment` lines onto `base` lines: for every KEY assigned in the
 * fragment, replace the base's assignment in place (or append if absent).
 * Non-assignment lines in the fragment (its header comments) are NOT copied —
 * only the key/value assignments are applied.
 */
function overlay(baseLines, fragmentLines) {
  const fragMap = new Map();
  for (const line of fragmentLines) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (m) fragMap.set(m[1], line);
  }

  const seen = new Set();
  const out = baseLines.map((line) => {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(line);
    if (m && fragMap.has(m[1])) {
      seen.add(m[1]);
      return fragMap.get(m[1]);
    }
    return line;
  });

  // Append any fragment keys not already present in base (e.g. SUPABASE_ADMIN_URL).
  const appended = [];
  for (const [key, line] of fragMap) {
    if (!seen.has(key)) appended.push(line);
  }
  if (appended.length) {
    if (out.length && out[out.length - 1].trim() !== '') out.push('');
    out.push(APPENDED_HEADER);
    out.push(...appended);
  }
  return out;
}

/** Map of KEY → its assignment line. A later line wins, as dotenv reads it. */
function assignments(lines) {
  const map = new Map();
  for (const line of lines) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(line);
    if (m) map.set(m[1], line);
  }
  return map;
}

/**
 * Undo `overlay` on the current `.env`: each key the fragment names takes its
 * value from the cloud backup, or goes if the backup never had it. Other lines
 * are kept. A key only the backup has is added back.
 */
function restore(currentLines, cloudLines, fragmentLines) {
  const local = assignments(fragmentLines);
  const cloud = assignments(cloudLines);
  const present = new Set();
  const out = [];
  for (const line of currentLines) {
    if (line === APPENDED_HEADER) continue;
    const key = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(line)?.[1];
    if (key) present.add(key);
    if (!key || !local.has(key)) out.push(line);
    else if (cloud.has(key)) out.push(cloud.get(key));
  }
  const missing = [...cloud]
    .filter(([key]) => !present.has(key))
    .map(([, line]) => line);
  if (out[out.length - 1] === '') out.pop();
  // The empty last element is the trailing newline.
  return [...out, ...missing, ''];
}

/**
 * The seeded test users need a password, and no password may live in a tracked
 * file (#1246). So `.env.local-supabase` carries none: this fills any missing or
 * blank TEST_USER_*_PASSWORD in the gitignored `.env` with a random value, once.
 * A value that is already there is left alone, so signing in keeps working across
 * switches. The values are never printed.
 */
const TEST_PASSWORD_KEYS = [
  'TEST_USER_PRIMARY_PASSWORD',
  'TEST_USER_SECONDARY_PASSWORD',
  'TEST_USER_TERTIARY_PASSWORD',
];

function ensureTestPasswords(lines) {
  const out = [...lines];
  const filled = [];
  for (const key of TEST_PASSWORD_KEYS) {
    const re = new RegExp(`^${key}=(.*)$`);
    const idx = out.findIndex((l) => re.test(l));
    const current = idx === -1 ? '' : re.exec(out[idx])[1].trim();
    if (current) continue;
    const value = crypto.randomBytes(24).toString('base64url');
    if (idx === -1) out.push(`${key}=${value}`);
    else out[idx] = `${key}=${value}`;
    filled.push(key);
  }
  return { lines: out, filled };
}

function switchToLocal() {
  if (!fs.existsSync(ENV)) die('.env not found — nothing to switch.');
  if (!fs.existsSync(ENV_LOCAL)) die('.env.local-supabase not found.');

  // First-ever local switch: snapshot the current (cloud) .env as the backup.
  if (!fs.existsSync(ENV_CLOUD)) {
    fs.copyFileSync(ENV, ENV_CLOUD);
    console.log(
      '✓ Backed up current .env → .env.cloud (your real cloud creds).'
    );
  } else {
    console.log(
      '• .env.cloud already exists — leaving your cloud backup untouched.'
    );
  }

  const overlaid = overlay(readLines(ENV), readLines(ENV_LOCAL));
  const { lines: merged, filled } = ensureTestPasswords(overlaid);
  fs.writeFileSync(ENV, merged.join('\n'));
  if (filled.length) {
    console.log(
      `✓ Generated random values in .env for: ${filled.join(', ')} (never printed).`
    );
  }
  console.log('✓ .env now points at LOCAL Supabase (http://localhost:54321).');
  console.log(
    '  Machine vars (GH_TOKEN, git identity, author info) preserved.'
  );
  console.log('  Run `pnpm run use:cloud` to restore cloud.');
}

function switchToCloud() {
  if (!fs.existsSync(ENV_CLOUD)) {
    die(
      '.env.cloud not found — no cloud backup to restore. ' +
        'Your cloud creds are only captured on the first `use:local`. ' +
        'If you have never switched to local, your .env already holds cloud.'
    );
  }
  if (!fs.existsSync(ENV)) {
    fs.copyFileSync(ENV_CLOUD, ENV);
  } else {
    if (!fs.existsSync(ENV_LOCAL)) die('.env.local-supabase not found.');
    const restored = restore(
      readLines(ENV),
      readLines(ENV_CLOUD),
      readLines(ENV_LOCAL)
    );
    fs.writeFileSync(ENV, restored.join('\n'));
  }
  console.log('✓ .env holds your cloud config from .env.cloud again.');
  console.log('  Values added or changed while local are kept.');
}

const target = process.argv[2];
if (target === 'local') switchToLocal();
else if (target === 'cloud') switchToCloud();
else die('Usage: node scripts/switch-env.js <local|cloud>');
