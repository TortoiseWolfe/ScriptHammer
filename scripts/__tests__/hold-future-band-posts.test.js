/**
 * A band post dated in the future stays off the site, pictures included, until a deploy that runs
 * after its publish time (scripts/ci/hold-future-band-posts.mjs).
 */

'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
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
    ({ holdFuturePosts: hold } = await import(
      '../ci/hold-future-band-posts.mjs'
    ));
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
    assert.match(
      deploy,
      /^ {2}schedule:\n(?: {4}#.*\n)* {4}- cron: '7 23 \* \* \*'/m
    );
  });
});
