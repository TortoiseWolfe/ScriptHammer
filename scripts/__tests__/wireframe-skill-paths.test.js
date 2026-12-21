/**
 * The wireframe generate skill must only name files the project holds (#1485).
 *
 * WHAT WENT WRONG. The skill told its helper to `cat` two theme templates under
 * `.specify/extensions/wireframe/templates/`. That folder never existed on main: the
 * files lived in an old install snapshot and went when the home-grown pipeline was
 * retired. Step 4 of the skill therefore failed for everyone, a fork owner included.
 * The skill's own reference SVG and the extension config pointed at a file that is
 * not there either.
 *
 * WHAT THIS CHECKS, offline: every path under `.specify/` or `features/` that these
 * two files write out in full exists in the checkout. A path with a placeholder in it
 * (`<feature>`, `{light,dark}`, `NN`) is not a path and is skipped by the pattern.
 *
 * SCOPE: the generate, screenshots, review and inspect skills plus the extension config.
 * The screenshots and inspect skills had the same fault: they ran `screenshots.py`
 * (deleted in bb940c8a, never replaced) and `inspect.py` (the real file is
 * `inspect-wireframes.py`). The scripts folder is checked separately below because the
 * screenshots Dockerfile has no extension for the pattern to see. The prep and view
 * skills name no script under that folder and are not covered.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const FILES = [
  '.claude/skills/speckit-wireframe-generate/SKILL.md',
  '.claude/skills/speckit-wireframe-screenshots/SKILL.md',
  '.claude/skills/speckit-wireframe-review/SKILL.md',
  '.claude/skills/speckit-wireframe-inspect/SKILL.md',
  '.specify/extensions/wireframe/wireframe-config.yml',
];
const SCRIPTS_RE =
  /\.specify\/extensions\/wireframe\/scripts\/[A-Za-z0-9_.-]*[A-Za-z0-9_]/g;
const PATH_RE =
  /(?:\.specify|features)\/[A-Za-z0-9_./-]*[A-Za-z0-9_]\.(?:svg|py|yml|yaml|md|json)\b/g;

function namedPaths(text) {
  return [...new Set(text.match(PATH_RE) || [])];
}

test('the pattern finds the old, missing template path (control)', () => {
  const old = 'cat .specify/extensions/wireframe/templates/light-theme.svg';
  assert.deepEqual(namedPaths(old), [
    '.specify/extensions/wireframe/templates/light-theme.svg',
  ]);
  assert.equal(fs.existsSync(path.join(ROOT, namedPaths(old)[0])), false);
});

test('the pattern skips a path with a placeholder in it', () => {
  assert.deepEqual(
    namedPaths(
      'specs/<feature>/wireframes/NN-<page>.svg and features/<cat>/x.svg'
    ),
    []
  );
});

for (const rel of FILES) {
  test(`${rel} names only files that exist`, () => {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const paths = namedPaths(text);
    assert.ok(
      paths.length > 0,
      `${rel} names no paths, so this check would prove nothing`
    );
    const missing = paths.filter((p) => !fs.existsSync(path.join(ROOT, p)));
    assert.deepEqual(
      missing,
      [],
      `${rel} names files that are not in the project: ${missing.join(', ')}`
    );
  });
}

test('the scripts pattern finds the old, missing inspector name (control)', () => {
  const old =
    'python3 .specify/extensions/wireframe/scripts/inspect.py --report';
  assert.deepEqual(old.match(SCRIPTS_RE), [
    '.specify/extensions/wireframe/scripts/inspect.py',
  ]);
  assert.equal(
    fs.existsSync(
      path.join(ROOT, '.specify/extensions/wireframe/scripts/inspect.py')
    ),
    false
  );
});

for (const rel of FILES.filter((f) => f.endsWith('SKILL.md'))) {
  test(`${rel} names only scripts that exist in the extension scripts folder`, () => {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const missing = [...new Set(text.match(SCRIPTS_RE) || [])].filter(
      (p) => !fs.existsSync(path.join(ROOT, p))
    );
    assert.deepEqual(
      missing,
      [],
      `${rel} names scripts that are not in the project: ${missing.join(', ')}`
    );
  });
}

test('the screenshots skill still points at a Dockerfile and a script that are tracked', () => {
  // `.specify/extensions/**` is gitignored with an allow-list; a file missing from it
  // exists on one disk and nowhere else, which is how screenshots.py was lost.
  // `git check-ignore` exits 0 for ignored, 1 for not ignored; anything else (no git,
  // no repository) is an error and must not read as "not ignored", or this proves nothing.
  const { spawnSync } = require('node:child_process');
  const isIgnored = (rel) => {
    const r = spawnSync('git', ['check-ignore', '-q', '--no-index', rel], {
      cwd: ROOT,
    });
    assert.ok(
      r.status === 0 || r.status === 1,
      `git check-ignore failed (${r.status}): ${r.stderr}`
    );
    return r.status === 0;
  };
  // Control: a script nobody allow-listed is ignored, so the probe can answer "ignored".
  assert.equal(
    isIgnored('.specify/extensions/wireframe/scripts/not-allow-listed.py'),
    true
  );
  for (const f of ['screenshots.py', 'Dockerfile']) {
    const rel = `.specify/extensions/wireframe/scripts/${f}`;
    assert.equal(
      isIgnored(rel),
      false,
      `${rel} is gitignored, so a fresh clone would not have it`
    );
  }
});
