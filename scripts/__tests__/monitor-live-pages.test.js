const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  readFileSync,
  mkdtempSync,
  writeFileSync,
  chmodSync,
} = require('node:fs');
const { spawnSync } = require('node:child_process');
const { tmpdir } = require('node:os');
const path = require('node:path');

/**
 * The monitor's live-page check must be able to fail (#1311).
 *
 * It printed a warning for a down page and exited 0, so the run stayed green and
 * the status summary read "Operational". This runs the step's own shell with a
 * stand-in `curl`, so the verdict tested is the one the runner would give.
 */
const ROOT = path.join(__dirname, '..', '..');
const workflow = readFileSync(
  path.join(ROOT, '.github/workflows/monitor.yml'),
  'utf8'
);

function stepScript(name) {
  const at = workflow.indexOf(`- name: ${name}\n        run: |\n`);
  assert.notEqual(at, -1, `the "${name}" step`);
  const lines = workflow.slice(at).split('\n').slice(2);
  const end = lines.findIndex((l) => l.trim() && !l.startsWith(' '.repeat(10)));
  return lines
    .slice(0, end)
    .map((l) => l.slice(10))
    .join('\n');
}

// A `curl` that answers from the URL: any URL matching $DOWN gets 404.
function runCheck(down) {
  const bin = mkdtempSync(path.join(tmpdir(), 'monitor-curl-'));
  const fake = path.join(bin, 'curl');
  writeFileSync(
    fake,
    '#!/bin/sh\nfor a; do url=$a; done\n' +
      'case "$url" in *"$DOWN") printf 404 ;; *) printf 200 ;; esac\n'
  );
  chmodSync(fake, 0o755);
  return spawnSync('bash', ['-e', '-c', stepScript('Check the live pages')], {
    encoding: 'utf8',
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      SITE_URL: 'https://example.test',
      DOWN: down,
    },
  });
}

test('passes when every page answers 200', () => {
  const run = runCheck('/nothing-is-down');
  assert.equal(run.status, 0, run.stdout + run.stderr);
});

test('fails and names the page that does not', () => {
  const run = runCheck('/storybook/');
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout, /::error::.*\/storybook\/ returned HTTP 404/);
  // The pages after the failing one are still checked and reported.
  assert.match(run.stdout, /\/status\/ is up/);
});

test('the monitor asks for no write access', () => {
  assert.doesNotMatch(workflow, /^\s+[a-z-]+: write\b/m);
});
