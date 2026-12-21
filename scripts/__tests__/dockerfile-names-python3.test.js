/**
 * The development image must install python3 on purpose (#1490).
 *
 * WHY. 45 files in scripts/, package.json and .husky run `python3` (the wireframe
 * sync during the build, the wireframe validator test, the PWA test server, the
 * husky graph steps). The dev image never named it: `/usr/bin/python3` arrived only
 * as a dependency of another package in the list, so a change to that package could
 * remove it with no warning and the first sign would be a failing build step.
 *
 * WHAT THIS PINS. A package line `python3` in the dev stage of docker/Dockerfile. A
 * comment that mentions python3 does not count, and neither does a longer package
 * name such as `python3-pip`.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const DOCKERFILE = path.join(__dirname, '..', '..', 'docker', 'Dockerfile');

/** True when the dev stage of a Dockerfile lists python3 as a package. */
function devStageNamesPython3(text) {
  const start = text.search(/^FROM\s+\S+\s+AS\s+dev\s*$/m);
  assert.notEqual(start, -1, 'the Dockerfile has no `AS dev` stage');
  const rest = text.slice(start + 1);
  const next = rest.search(/^FROM\s/m);
  const stage = next === -1 ? rest : rest.slice(0, next);
  return stage
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .some((line) => /^python3(\s|\\|$)/.test(line));
}

test('the dev stage installs python3 as a named package', () => {
  assert.ok(
    devStageNamesPython3(fs.readFileSync(DOCKERFILE, 'utf8')),
    'docker/Dockerfile must list python3 in the dev stage apt-get install (#1490)'
  );
});

test('the check can fail: it refuses a stage that only mentions python3', () => {
  const head = 'FROM node AS base\nFROM base AS dev\nRUN apt-get install -y \\\n';
  assert.equal(
    devStageNamesPython3(`${head}    git \\\n    curl\n`),
    false,
    'no python3 line at all'
  );
  assert.equal(
    devStageNamesPython3(`${head}    # python3 arrives via chromium\n    git\n`),
    false,
    'a comment is not a package'
  );
  assert.equal(
    devStageNamesPython3(`${head}    python3-pip \\\n    git\n`),
    false,
    'a longer package name is not python3'
  );
  assert.equal(
    devStageNamesPython3(`${head}    git \\\n    python3 \\\n    curl\n`),
    true
  );
  assert.equal(
    devStageNamesPython3(`${head}    git\nFROM base AS prod\n    python3\n`),
    false,
    'python3 in a later stage does not count'
  );
});
