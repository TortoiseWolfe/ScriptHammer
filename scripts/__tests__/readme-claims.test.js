/**
 * The README must not tell a fork owner to run something the project does not ship (#1484).
 *
 * WHAT WENT WRONG. Two example prompts near the end of the README began with
 * `/speckit.workflow`. That command lived only in the author's own home folder, so it
 * looked fine to its author and gave a fork owner nothing. The README also said "Twelve"
 * Deno Edge Functions when `supabase/functions` held eighteen.
 *
 * WHAT THIS CHECKS, offline, from files in the repo:
 *   1. Every slash command that starts a line in the README resolves to a file the
 *      project ships: `.claude/commands/<name>.md` or `.claude/skills/<name>/SKILL.md`.
 *   2. If the README puts a number in front of "Edge Functions", it is the real count of
 *      function folders under `supabase/functions` (folders starting with `_` are shared
 *      code, not functions). Dropping the number is also fine, and is what it does now.
 *
 * WHAT IT CANNOT CHECK: a command that exists only in the reader's own setup is exactly
 * what a repo cannot see, so a slash command not at the start of a line is not examined.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const README = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');

const NUMBER_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20,
};

function shippedCommands() {
  const names = new Set();
  const commands = path.join(ROOT, '.claude', 'commands');
  for (const f of fs.readdirSync(commands)) {
    if (f.endsWith('.md')) names.add(f.slice(0, -3));
  }
  const skills = path.join(ROOT, '.claude', 'skills');
  for (const d of fs.readdirSync(skills)) {
    if (fs.existsSync(path.join(skills, d, 'SKILL.md'))) names.add(d);
  }
  return names;
}

function functionFolders() {
  const dir = path.join(ROOT, 'supabase', 'functions');
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('_'))
    .map((e) => e.name);
}

// Parse the helper: a slash command at the start of a line, outside prose.
function readmeSlashCommands(text) {
  const found = [];
  text.split('\n').forEach((line, i) => {
    const m = line.match(/^\/([a-z][a-z0-9.-]*)(?=\s|$)/);
    if (m) found.push({ name: m[1], line: i + 1 });
  });
  return found;
}

test('the parser finds a command at the start of a line (control)', () => {
  const hits = readmeSlashCommands('text\n/not.a.real.command do a thing\n  indented /x');
  assert.deepEqual(hits, [{ name: 'not.a.real.command', line: 2 }]);
  assert.equal(shippedCommands().has('not.a.real.command'), false);
});

test('every slash command the README starts a line with is shipped by the project', () => {
  const shipped = shippedCommands();
  const missing = readmeSlashCommands(README).filter((c) => !shipped.has(c.name));
  assert.deepEqual(
    missing,
    [],
    `README names slash commands with no file behind them: ${missing
      .map((c) => `/${c.name} (line ${c.line})`)
      .join(', ')}`
  );
});

test('the README finds at least one slash command, so the check above is not vacuous', () => {
  assert.ok(readmeSlashCommands(README).length > 0);
});

test('any count the README gives for Edge Functions is the real number of function folders', () => {
  const real = functionFolders().length;
  assert.ok(real > 0, 'supabase/functions held no function folders');
  const claims = [...README.matchAll(/\b([A-Za-z]+|\d+)\s+(?:Deno\s+)?Edge Functions\b/gi)]
    .map((m) => ({ word: m[1], n: /^\d+$/.test(m[1]) ? Number(m[1]) : NUMBER_WORDS[m[1].toLowerCase()] }))
    .filter((c) => c.n !== undefined);
  for (const c of claims) {
    assert.equal(c.n, real, `README says ${c.word} Edge Functions; supabase/functions has ${real}`);
  }
});
