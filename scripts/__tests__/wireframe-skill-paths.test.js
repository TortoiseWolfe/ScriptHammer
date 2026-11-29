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
 * SCOPE, said plainly: only the generate skill and the extension config. The other
 * wireframe skills name files too, and this does not vouch for them.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const FILES = [
  '.claude/skills/speckit-wireframe-generate/SKILL.md',
  '.specify/extensions/wireframe/wireframe-config.yml',
];
const PATH_RE = /(?:\.specify|features)\/[A-Za-z0-9_./-]*[A-Za-z0-9_]\.(?:svg|py|yml|yaml|md|json)\b/g;

function namedPaths(text) {
  return [...new Set(text.match(PATH_RE) || [])];
}

test('the pattern finds the old, missing template path (control)', () => {
  const old = 'cat .specify/extensions/wireframe/templates/light-theme.svg';
  assert.deepEqual(namedPaths(old), ['.specify/extensions/wireframe/templates/light-theme.svg']);
  assert.equal(fs.existsSync(path.join(ROOT, namedPaths(old)[0])), false);
});

test('the pattern skips a path with a placeholder in it', () => {
  assert.deepEqual(namedPaths('specs/<feature>/wireframes/NN-<page>.svg and features/<cat>/x.svg'), []);
});

for (const rel of FILES) {
  test(`${rel} names only files that exist`, () => {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const paths = namedPaths(text);
    assert.ok(paths.length > 0, `${rel} names no paths, so this check would prove nothing`);
    const missing = paths.filter((p) => !fs.existsSync(path.join(ROOT, p)));
    assert.deepEqual(missing, [], `${rel} names files that are not in the project: ${missing.join(', ')}`);
  });
}
