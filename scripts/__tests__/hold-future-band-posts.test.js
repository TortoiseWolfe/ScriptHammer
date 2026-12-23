/**
 * A band post dated in the future stays off the site, pictures included, until a deploy that runs
 * after its publish time (scripts/ci/hold-future-band-posts.mjs).
 */

'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const NOW = new Date('2027-03-02T23:07:00Z');

let overlay;
let hold;

function post(slug, date) {
  const line = date === null ? '' : `date: ${date}\n`;
  fs.writeFileSync(
    path.join(overlay, 'public', 'blog', `${slug}.md`),
    `---\ntitle: 'A post'\n${line}slug: ${slug}\n---\n\ndate: 1999-01-01\n`
  );
  const images = path.join(overlay, 'public', 'blog-images', slug);
  fs.mkdirSync(images, { recursive: true });
  fs.writeFileSync(path.join(images, 'featured.jpg'), 'x');
}

const has = (...p) => fs.existsSync(path.join(overlay, 'public', ...p));

describe('hold-future-band-posts.mjs', () => {
  beforeEach(async () => {
    overlay = fs.mkdtempSync(path.join(os.tmpdir(), 'overlay-'));
    fs.mkdirSync(path.join(overlay, 'public', 'blog'), { recursive: true });
    ({ holdFuturePosts: hold } =
      await import('../ci/hold-future-band-posts.mjs'));
  });
  afterEach(() => fs.rmSync(overlay, { recursive: true, force: true }));

  it('keeps a post whose time has come and removes one whose time has not', () => {
    post('page-1', '2027-03-02T18:00:00-05:00');
    post('page-2', '2027-03-03T18:00:00-05:00');
    assert.deepStrictEqual(
      hold(overlay, NOW).map((h) => h.slug),
      ['page-2']
    );
    assert.ok(has('blog', 'page-1.md') && has('blog-images', 'page-1'));
    assert.ok(!has('blog', 'page-2.md') && !has('blog-images', 'page-2'));
  });

  it('holds a post until its hour, not only its day', () => {
    post('page-1', '2027-03-02T18:00:00-05:00');
    assert.strictEqual(
      hold(overlay, new Date('2027-03-02T14:00:00Z')).length,
      1
    );
  });

  it('fails on a post with no date instead of publishing it', () => {
    post('page-1', null);
    assert.throws(() => hold(overlay, NOW), /no readable date/);
    assert.ok(has('blog', 'page-1.md'));
  });

  it('does nothing when the overlay has no blog folder', () => {
    fs.rmSync(path.join(overlay, 'public', 'blog'), { recursive: true });
    assert.deepStrictEqual(hold(overlay, NOW), []);
  });

  it('is wired into the overlay before the copy, and the deploy runs daily', () => {
    const sh = fs
      .readFileSync(path.join(ROOT, 'scripts', 'ci', 'band-overlay.sh'), 'utf8')
      .split('\n')
      .filter((l) => !/^\s*#/.test(l))
      .join('\n');
    const at = sh.indexOf('hold-future-band-posts.mjs "$work/band/overlay"');
    assert.ok(at >= 0, 'band-overlay.sh no longer holds future posts');
    assert.ok(at < sh.indexOf('cp -a "$work/band/overlay/." .'));
    const deploy = fs.readFileSync(
      path.join(ROOT, '.github', 'workflows', 'deploy.yml'),
      'utf8'
    );
    // GitHub starts these runs three to seven hours late, so they are spread over the afternoon
    // and one of them lands soon after 6 PM Eastern.
    assert.match(
      deploy,
      /^ {2}schedule:\n(?: {4}#.*\n)* {4}- cron: '7 16-20 \* \* \*'\n {4}- cron: '7 23 \* \* \*'/m
    );
    assert.match(deploy, /if: needs\.on-time\.outputs\.go == 'true'/);
  });

  it('a timed deploy waits for 6 PM Eastern, and a push never waits', () => {
    const deploy = fs.readFileSync(
      path.join(ROOT, '.github', 'workflows', 'deploy.yml'),
      'utf8'
    );
    const step = deploy.match(/id: clock\n[\s\S]*?run: \|\n((?: {10}.*\n)+)/);
    assert.ok(step, 'the clock step is in deploy.yml');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'on-time-'));
    // A stand-in for `date`, so the test can pick the hour.
    fs.writeFileSync(path.join(dir, 'date'), '#!/bin/sh\necho "$FAKE_HOUR"\n', {
      mode: 0o755,
    });
    const go = (event, hour) => {
      const output = path.join(dir, 'output');
      fs.writeFileSync(output, '');
      execFileSync('bash', ['-c', step[1]], {
        env: {
          PATH: `${dir}:${process.env.PATH}`,
          EVENT: event,
          FAKE_HOUR: String(hour),
          GITHUB_OUTPUT: output,
        },
      });
      return fs.readFileSync(output, 'utf8').trim();
    };
    for (const hour of [6, 11, 17])
      assert.equal(go('schedule', hour), 'go=false', `hour ${hour}`);
    for (const hour of [18, 23, 0, 5])
      assert.equal(go('schedule', hour), 'go=true', `hour ${hour}`);
    assert.equal(go('push', 11), 'go=true');
    assert.equal(go('workflow_dispatch', 11), 'go=true');
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
