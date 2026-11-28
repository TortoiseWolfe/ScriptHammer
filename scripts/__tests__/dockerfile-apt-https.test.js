/**
 * The development image must fetch Debian packages over https, with retries (#1546).
 *
 * WHY. On the tower the same .deb downloaded five times over plain http came back
 * with the wrong sha256 three times, at full length with different bytes each time:
 * something on the network path alters http in transit. `apt-get install` of about
 * 150 packages then fails by chance with `Hash Sum mismatch`. Over https every
 * complete download was right (TLS rejects altered bytes), and the two that were cut
 * short are what `Acquire::Retries` is for.
 *
 * WHAT THIS PINS, in the dev stage of docker/Dockerfile, before the big install:
 *   1. `Acquire::Retries` is set.
 *   2. `ca-certificates` is installed first (the slim base has none, so https needs it).
 *   3. The Debian sources are rewritten from http to https.
 * A comment that mentions these does not count.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const DOCKERFILE = path.join(__dirname, '..', '..', 'docker', 'Dockerfile');

/** The dev stage as code lines, with comments removed and `\` continuations joined. */
function devStageInstructions(text) {
  const start = text.search(/^FROM\s+\S+\s+AS\s+dev\s*$/m);
  assert.notEqual(start, -1, 'the Dockerfile has no `AS dev` stage');
  const rest = text.slice(start + 1);
  const next = rest.search(/^FROM\s/m);
  const stage = next === -1 ? rest : rest.slice(0, next);
  const code = stage
    .split('\n')
    .filter((line) => !line.trim().startsWith('#'))
    .join('\n');
  return code
    .replace(/\\\n/g, ' ')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/** What is wrong with the dev stage's apt setup; empty when it is right. */
function aptProblems(text) {
  const lines = devStageInstructions(text);
  const firstInstall = lines.findIndex((l) =>
    /apt-get install(?! -y --no-install-recommends ca-certificates)/.test(l)
  );
  const before = lines.slice(
    0,
    firstInstall === -1 ? lines.length : firstInstall
  );
  const setup = before.join(' ');
  const problems = [];
  if (!/Acquire::Retries/.test(setup))
    problems.push('Acquire::Retries is not set');
  if (!/apt-get install[^&]*\bca-certificates\b/.test(setup))
    problems.push('ca-certificates is not installed before the big install');
  if (!/sed -i [^&]*https:\/\/deb\.debian\.org[^&]*debian\.sources/.test(setup))
    problems.push('the Debian sources are not rewritten to https');
  return problems;
}

test('the dev stage fetches Debian packages over https, with retries', () => {
  assert.deepEqual(aptProblems(fs.readFileSync(DOCKERFILE, 'utf8')), []);
});

test('the check can fail: each missing piece is reported', () => {
  const stage = (body) => `FROM node AS base\nFROM base AS dev\n${body}`;
  const big = 'RUN apt-get update && apt-get install -y git chromium\n';
  const bootstrap =
    'RUN printf \'Acquire::Retries "5";\\n\' > /etc/apt/apt.conf.d/80-retries \\\n' +
    ' && apt-get update \\\n' +
    ' && apt-get install -y --no-install-recommends ca-certificates \\\n' +
    " && sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources\n";

  assert.equal(
    aptProblems(stage(bootstrap + big)).length,
    0,
    'the right shape passes'
  );
  assert.equal(aptProblems(stage(big)).length, 3, 'nothing set up');
  assert.equal(
    aptProblems(
      stage(bootstrap.replace('Acquire::Retries', 'Acquire::Other') + big)
    ).length,
    1,
    'no retries'
  );
  // A bootstrap that installs something else is itself the first real install, so
  // nothing counts as set up before it: the point is that ca-certificates is named.
  assert.ok(
    aptProblems(
      stage(bootstrap.replace(' ca-certificates', ' curl') + big)
    ).includes('ca-certificates is not installed before the big install'),
    'no ca-certificates'
  );
  assert.equal(
    aptProblems(stage(bootstrap.replace('https://deb', 'http://deb') + big))
      .length,
    1,
    'sources left on http'
  );
  assert.equal(
    aptProblems(
      stage(
        `# Acquire::Retries, ca-certificates, https://deb.debian.org debian.sources\n${big}`
      )
    ).length,
    3,
    'a comment is not a setup step'
  );
  assert.equal(
    aptProblems(stage(big + bootstrap)).length,
    3,
    'setup after the big install is too late'
  );
});
