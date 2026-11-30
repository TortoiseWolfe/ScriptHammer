/**
 * The dev image must not re-own node_modules one file at a time (#1482).
 *
 * `RUN chown -R node:node /app/node_modules` walked every installed package
 * file and printed nothing for about 9 minutes (552 s in the first rehearsal).
 * A new fork builds the image twice -- once to run the rebrand, once after the
 * rebrand renames the package -- so it paid that twice. The walk was redundant:
 * `COPY --from=deps --chown=node:node /app/node_modules` sets the owner of every
 * file inside. Only the mount point itself needs an owner before that, which a
 * non-recursive chown gives it.
 *
 * Two assertions, because either alone can pass while the cost is back:
 * no recursive chown of node_modules, and the owner-setting COPY still exists
 * (without it, dropping the recursive chown would leave root-owned packages).
 */
const test = require('node:test');
const assert = require('node:assert');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const dockerfile = readFileSync(
  join(__dirname, '..', '..', 'docker', 'Dockerfile'),
  'utf8'
);

// Join backslash-continued lines so `chown -R ... \ /app/node_modules` is one line.
const instructions = dockerfile
  .replace(/\\\r?\n/g, ' ')
  .split('\n')
  .filter((l) => !l.trim().startsWith('#'));

test('no instruction recursively changes the owner of node_modules', () => {
  // One RUN line chains several commands with `&&`; judge each command alone, so a
  // recursive chown of /app/.next beside a plain chown of node_modules is not an offender.
  const commands = instructions.flatMap((l) => l.split(/&&|;|\|/));
  const offenders = commands.filter(
    (c) => /\bchown\b.*\s-\w*R/.test(c) && /\/app\/node_modules/.test(c)
  );
  assert.deepStrictEqual(offenders, []);
});

test('the mount point still gets an owner, non-recursively', () => {
  assert.ok(
    instructions.some((l) =>
      /\bchown node:node \/app\/node_modules(\s|$)/.test(l)
    ),
    'the node_modules mount point has no owner set before the named volume mounts'
  );
});

test('the copy that sets every file owner is still there', () => {
  assert.ok(
    instructions.some((l) =>
      /^COPY --from=deps --chown=node:node \/app\/node_modules /.test(l.trim())
    ),
    'COPY --from=deps --chown=node:node /app/node_modules is gone'
  );
});
