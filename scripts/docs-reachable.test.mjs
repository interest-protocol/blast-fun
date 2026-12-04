import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import test from 'node:test';
import ledger from './eslint/docs-unreachable-ledger.json' with { type: 'json' };

// A document an agent cannot reach is a document an agent will not read. It still rots,
// and a stale spec teaches the next agent something false. Reachable means: a root
// instruction file or a tracked source file names it, or a chain of links leads to it.
const tracked = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean);
const docs = tracked.filter((file) => file.endsWith('.md'));
const LINK = /\[[^\]]*\]\(\s*<?([^)>\s]+)/g;
const read = (file) => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };

function reachable() {
  const seen = new Set();
  const queue = docs.filter((file) => /(^|\/)(AGENTS|CLAUDE)\.md$/.test(file)
    || /(^|\/)SKILL\.md$/.test(file)
    || file === 'README.md'
    || file === '.github/pull_request_template.md');
  // The ledger names every orphan, so counting it as a mention would make the check
  // vacuous: each ledgered file would look reachable through the ledger itself.
  const LEDGER = 'scripts/eslint/docs-unreachable-ledger.json';
  for (const file of tracked.filter((f) => !f.endsWith('.md') && f !== LEDGER)) {
    const text = read(file);
    if (!text) continue;
    for (const doc of docs) if (text.includes(doc)) queue.push(doc);
  }
  while (queue.length) {
    const current = queue.pop();
    if (seen.has(current) || !docs.includes(current)) continue;
    seen.add(current);
    const base = dirname(current);
    for (const [, raw] of read(current).matchAll(LINK)) {
      const link = raw.split('#')[0].trim();
      if (!link || link.startsWith('http') || link.startsWith('mailto:')) continue;
      const target = normalize(join(base, link));
      if (docs.includes(target)) queue.push(target);
    }
  }
  return seen;
}

test('every document is reachable, or ledgered while it waits to be linked or deleted', () => {
  const seen = reachable();
  const orphans = docs.filter((file) => !seen.has(file) && !ledger.includes(file));
  assert.deepEqual(orphans, [],
    `unreachable document(s). Link them from a README or AGENTS.md, delete them, or add\n`
    + `them to docs-unreachable-ledger.json with a plan:\n  ${orphans.join('\n  ')}`);
});

test('the ledger only shrinks: sorted, no duplicates, every entry still tracked and still unreachable', () => {
  assert.deepEqual(ledger, [...ledger].sort(), 'keep docs-unreachable-ledger.json sorted');
  assert.equal(new Set(ledger).size, ledger.length, 'no duplicate ledger entries');
  const seen = reachable();
  for (const file of ledger) {
    assert.ok(docs.includes(file), `${file} is gone: remove it from docs-unreachable-ledger.json`);
    assert.ok(!seen.has(file), `${file} is reachable now: remove it from docs-unreachable-ledger.json`);
  }
});
