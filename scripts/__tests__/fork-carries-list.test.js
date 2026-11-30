/**
 * The fork guide's "what your fork still carries" table must match the repository (#1486).
 *
 * THE FAILURE THIS ENDS. A rebranded fork keeps the template author's own pages (a 3D city,
 * a pricing page, terms, credits, two footer links), and the guide never said so, so a fork
 * owner could ship them under their own name without knowing. The first version of the
 * issue also quoted a 41 MB band page that no longer exists on main, which is how a list
 * like this goes stale: nothing re-counted it.
 *
 * This asserts the table names only paths that exist, that every one of those paths is in
 * the table, and that the size it quotes is the size on disk, rounded to a whole megabyte.
 */
const test = require('node:test');
const assert = require('node:assert');
const { existsSync, readFileSync, readdirSync, statSync } = require('node:fs');
const { join } = require('node:path');

const ROOT = join(__dirname, '..', '..');
const GUIDE = readFileSync(join(ROOT, 'docs', 'FORKING.md'), 'utf8');

/** The heading, then everything up to the next heading of the same level. */
const SECTION_RE =
  /### What your fork still carries, and how to remove it\n([\s\S]*?)\n### /;

/** Every path the table must name. Add a row to the guide and to this list together. */
const CARRIED_PATHS = [
  'public/twins',
  'src/twin',
  'src/app/chatt',
  'src/app/twins',
  'public/chatt-atlas-og.jpg',
  'public/chatt-diorama-og.jpg',
  'src/app/pricing',
  'supabase/migrations/20251006_complete_monolithic_setup.sql',
  'src/app/terms',
  'src/app/credits',
  'src/config/footer-links.ts',
];

function section() {
  const m = GUIDE.match(SECTION_RE);
  assert.ok(
    m,
    'docs/FORKING.md lost its "What your fork still carries" section'
  );
  return m[1];
}

function bytesIn(dir) {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    total += entry.isDirectory() ? bytesIn(p) : statSync(p).size;
  }
  return total;
}

const toMegabytes = (bytes) => Math.round(bytes / 1024 / 1024);

test('the section exists and is not empty (control)', () => {
  assert.ok(section().length > 400, 'the section is suspiciously short');
});

test('every path the table names exists in the repository', () => {
  for (const p of CARRIED_PATHS) {
    assert.ok(existsSync(join(ROOT, p)), `${p} is listed but does not exist`);
  }
});

test('the table names every path in the list above', () => {
  const body = section();
  for (const p of CARRIED_PATHS) {
    assert.ok(
      body.includes(p),
      `${p} exists but the table in docs/FORKING.md does not name it`
    );
  }
});

test('the footer links the table tells a fork to delete are still there', () => {
  const links = readFileSync(join(ROOT, 'src/config/footer-links.ts'), 'utf8');
  for (const host of ['crudgames.com', 'geolarp.com']) {
    assert.ok(links.includes(host), `${host} is no longer in footer-links.ts`);
    assert.ok(section().includes(host), `the table does not name ${host}`);
  }
});

test('the ScriptHammer credit still carries rebrand:keep', () => {
  const links = readFileSync(join(ROOT, 'src/config/footer-links.ts'), 'utf8');
  assert.match(links, /ScriptHammer',\s*\/\/ rebrand:keep/);
});

test('the megabyte figure for public/twins is the size on disk', () => {
  const m = section().match(/public\/twins`? \(about (\d+) MB\)/);
  assert.ok(m, 'the table no longer states the size of public/twins');
  const actual = toMegabytes(bytesIn(join(ROOT, 'public', 'twins')));
  assert.strictEqual(
    Number(m[1]),
    actual,
    `the guide says about ${m[1]} MB, the folder is ${actual} MB`
  );
});

test('the rounding would catch a stale figure (control)', () => {
  // The issue's retired numbers: 53,537,571 bytes is 51 MB, and a 90 MB claim is not.
  assert.strictEqual(toMegabytes(53537571), 51);
  assert.notStrictEqual(toMegabytes(53537571), 90);
});
