'use strict';
/**
 * `use:local` then `use:cloud` must give back the cloud values without losing what was added or
 * changed in .env in between (#1630). Runs the real script against a throwaway copy of the repo
 * layout with made-up values, so no real .env is read.
 */
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const REAL = path.resolve(__dirname, '..', '..');
const CLOUD = [
  '# my settings',
  'NEXT_PUBLIC_SUPABASE_URL=https://cloud.example',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY=cloud-anon',
  'GH_TOKEN=old-token',
  '',
].join('\n');

describe('use:local then use:cloud', () => {
  let dir;
  const file = (name) => path.join(dir, name);
  const read = () => fs.readFileSync(file('.env'), 'utf8');
  const run = (target) =>
    execFileSync('node', [file('scripts/switch-env.js'), target], {
      encoding: 'utf8',
    });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switch-env-trip-'));
    fs.mkdirSync(file('scripts'));
    fs.copyFileSync(
      path.join(REAL, 'scripts', 'switch-env.js'),
      file('scripts/switch-env.js')
    );
    fs.copyFileSync(
      path.join(REAL, '.env.local-supabase'),
      file('.env.local-supabase')
    );
    fs.writeFileSync(file('.env'), CLOUD);
  });

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('keeps a value changed and a value added while local', () => {
    run('local');
    fs.writeFileSync(
      file('.env'),
      `${read().replace('GH_TOKEN=old-token', 'GH_TOKEN=new-token')}\nADDED_WHILE_LOCAL=yes\n`
    );
    run('cloud');
    const env = read();
    assert.match(env, /^GH_TOKEN=new-token$/m);
    assert.match(env, /^ADDED_WHILE_LOCAL=yes$/m);
  });

  it('puts the cloud values back and leaves no local backend key behind', () => {
    run('local');
    run('cloud');
    const env = read();
    assert.match(env, /^NEXT_PUBLIC_SUPABASE_URL=https:\/\/cloud\.example$/m);
    assert.match(env, /^NEXT_PUBLIC_SUPABASE_ANON_KEY=cloud-anon$/m);
    assert.doesNotMatch(env, /^SUPABASE_ADMIN_URL=/m);
    assert.doesNotMatch(env, /^SUPABASE_SERVICE_ROLE_KEY=/m);
    assert.doesNotMatch(env, /added by/);
  });

  it('keeps the generated test passwords, so the next local switch reuses them', () => {
    const passwords = () => read().match(/^TEST_USER_\w+_PASSWORD=.+$/gm);
    run('local');
    const first = passwords();
    assert.equal(first.length, 3);
    run('cloud');
    run('local');
    assert.deepEqual(passwords(), first);
  });

  it('never rewrites the cloud backup', () => {
    run('local');
    run('cloud');
    run('local');
    assert.equal(fs.readFileSync(file('.env.cloud'), 'utf8'), CLOUD);
  });

  it('restores a key that was deleted while local', () => {
    run('local');
    fs.writeFileSync(file('.env'), read().replace(/^GH_TOKEN=.*\n/m, ''));
    run('cloud');
    assert.match(read(), /^GH_TOKEN=old-token$/m);
    assert.ok(read().endsWith('\n'), 'lost the trailing newline');
  });
});
