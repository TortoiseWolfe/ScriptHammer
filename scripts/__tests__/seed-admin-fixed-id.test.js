const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');

/**
 * The seeded admin must get the fixed id the rest of the app looks it up by (#1601).
 *
 * The seeder declared the id and never passed it to createUser, so Auth picked a
 * random one. Nothing failed at seed time; welcome messages and db:reset's sample
 * conversation then missed the admin on every fresh local database.
 */
const ROOT = path.join(__dirname, '..', '..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');
const FIXED = '00000000-0000-0000-0000-000000000001';

test('the seeder creates the admin with its fixed id', () => {
  const src = read('scripts/seed-test-users.ts');
  const call = src.match(/auth\.admin\.createUser\(\{[\s\S]*?ADMIN_PASSWORD/);
  assert.ok(call, 'the admin createUser call');
  assert.match(call[0], /^\s*id: ADMIN_USER\.id,/m);
});

test('the seeder, the reset script and the welcome service agree on the id', () => {
  assert.match(
    read('scripts/seed-test-users.ts'),
    new RegExp(`id: '${FIXED}'`)
  );
  for (const file of [
    'scripts/reset-database.ts',
    'src/services/messaging/welcome-service.ts',
  ]) {
    assert.match(
      read(file),
      new RegExp(`ADMIN_USER_ID = '${FIXED}'`),
      `${file} names a different admin id`
    );
  }
});
