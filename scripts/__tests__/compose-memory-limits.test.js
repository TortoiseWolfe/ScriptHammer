// Every Compose service carries a memory limit. A container with none can take
// the whole machine, and the kernel then kills whatever it likes.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');

// Line-based on purpose: the service names change when a fork is rebranded, and
// this needs no YAML dependency.
function services(text) {
  const found = [];
  let inServices = false;
  for (const line of text.split('\n')) {
    if (/^[^\s#]/.test(line)) {
      inServices = /^services:/.test(line);
      continue;
    }
    if (!inServices) continue;
    const key = line.match(/^ {2}([A-Za-z0-9_.-]+):\s*(&\S+)?\s*$/);
    if (key) found.push({ name: key[1], limited: false });
    else if (found.length && /^ {4}mem_limit:\s*\S/.test(line))
      found[found.length - 1].limited = true;
  }
  return found;
}

const unlimited = (text) =>
  services(text)
    .filter((s) => !s.limited)
    .map((s) => s.name);

// The override file is generated per worktree and only adds volumes.
function composeFiles() {
  return ['.', 'docker'].flatMap((dir) =>
    fs
      .readdirSync(path.join(ROOT, dir))
      .filter((f) => /^(docker-)?compose.*\.ya?ml$/.test(f))
      .filter((f) => !f.includes('override'))
      .map((f) => path.join(dir, f))
  );
}

test('the check names a service with no limit', () => {
  const bad =
    'services:\n  a:\n    image: x\n    mem_limit: 1g\n  b:\n    image: y\n';
  assert.deepStrictEqual(unlimited(bad), ['b']);
});

test('the check passes a file where every service has a limit', () => {
  const good = 'services:\n  a:\n    mem_limit: 1g\nvolumes:\n  data:\n';
  assert.deepStrictEqual(unlimited(good), []);
});

test('every Compose service in this repo has a memory limit', () => {
  const files = composeFiles();
  assert.ok(files.length > 0, 'no Compose file found');
  for (const file of files) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.ok(services(text).length > 0, `${file}: no services were read`);
    assert.deepStrictEqual(unlimited(text), [], `${file}: add mem_limit`);
  }
});
