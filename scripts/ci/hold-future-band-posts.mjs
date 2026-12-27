#!/usr/bin/env node
/**
 * Hold back band posts whose publish time has not come yet.
 *
 * The site is static, so a post appears when a build includes it. The band's posts arrive from a
 * private repository at deploy time (scripts/ci/band-overlay.sh). This runs on that checkout before
 * the copy and removes each post dated in the future, with its pictures, so a week of posts can be
 * merged together and still appear one at a time. The next deploy after a post's time includes it;
 * deploy.yml also runs each evening so that does not depend on somebody pushing.
 *
 * Usage: node scripts/ci/hold-future-band-posts.mjs <overlay folder>
 * A post with no readable `date:` is an error, not a guess: publishing it would be the wrong way to fail.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---/;

function field(text, name) {
  const block = text.match(FRONTMATTER)?.[1] ?? '';
  const value = block.match(
    new RegExp(`^${name}:[ \\t]*(.+?)[ \\t]*$`, 'm')
  )?.[1];
  return value?.replace(/^(['"])(.*)\1$/, '$2');
}

export function holdFuturePosts(overlay, now = new Date()) {
  const blog = path.join(overlay, 'public', 'blog');
  if (!fs.existsSync(blog)) return [];

  const held = [];
  for (const file of fs.readdirSync(blog).sort()) {
    if (!file.endsWith('.md') || /^[A-Z]+\.md$/.test(file)) continue;
    const full = path.join(blog, file);
    const text = fs.readFileSync(full, 'utf8');
    const date = new Date(field(text, 'date') ?? '');
    if (Number.isNaN(date.getTime())) {
      throw new Error(`${file} has no readable date in its frontmatter`);
    }
    if (date <= now) continue;

    const slug = field(text, 'slug') ?? path.basename(file, '.md');
    if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) {
      throw new Error(`${file} has an unusable slug: ${slug}`);
    }
    fs.rmSync(full);
    fs.rmSync(path.join(overlay, 'public', 'blog-images', slug), {
      recursive: true,
      force: true,
    });
    held.push({ slug, date: date.toISOString() });
  }
  return held;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const overlay = process.argv[2];
  if (!overlay) {
    console.error('Usage: hold-future-band-posts.mjs <overlay folder>');
    process.exit(2);
  }
  const held = holdFuturePosts(overlay);
  console.log(
    `::notice::${held.length} band post(s) held until their publish time`
  );
}
