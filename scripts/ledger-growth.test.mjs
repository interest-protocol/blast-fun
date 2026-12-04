import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { baseRef, ledgerAt, ledgerGrowth, lists } from './eslint/ledger-growth.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// Every ledger in this repository, and the sentence each one's growth should provoke.
const LEDGERS = [
  { path: 'scripts/eslint/ui-language-legacy.json',
    fix: 'say what the trader gets instead; do not ledger new copy' },
  { path: 'scripts/eslint/asset-identity-legacy.json',
    fix: 'fix the shared path so it reaches every asset; do not ledger a new special case' },
  { path: 'scripts/eslint/docs-unreachable-ledger.json',
    fix: 'link the document or delete it; do not ledger a new orphan' },
];

test('ledgerGrowth names every new allowance and ignores every removal', () => {
  assert.deepEqual(ledgerGrowth(['a', 'b'], ['a', 'b']), []);
  assert.deepEqual(ledgerGrowth(['a', 'b'], ['a']), [], 'a removal is not growth');
  assert.deepEqual(ledgerGrowth(['a'], ['a', 'b']), ['allowed: b']);
  // A swap keeps the count identical, which is exactly what a ceiling cannot see.
  assert.deepEqual(ledgerGrowth(['a'], ['b']), ['allowed: b'], 'a swap is growth');

  // Named lists are compared list by list, so an entry cannot move between them unseen.
  assert.deepEqual(ledgerGrowth({ one: ['a'], two: [] }, { one: ['a'], two: [] }), []);
  assert.deepEqual(ledgerGrowth({ one: ['a'], two: [] }, { one: [], two: ['a'] }), ['two: a']);
  assert.deepEqual(ledgerGrowth({ one: [] }, { one: [], three: ['a'] }), ['three: a'],
    'a brand new list is growth');

  // A pinned-declarations map: a new file under an existing name is a new allowance.
  assert.deepEqual(ledgerGrowth({ pins: { COIN: ['a.ts'] } }, { pins: { COIN: ['a.ts'] } }), []);
  assert.deepEqual(ledgerGrowth({ pins: { COIN: ['a.ts'] } }, { pins: { COIN: ['a.ts', 'b.ts'] } }),
    ['pins: COIN -> b.ts']);

  // A line number is not part of an allowance: the violation moved, it is not a new one.
  assert.deepEqual(ledgerGrowth(['f.ts:10 NAME'], ['f.ts:42 NAME']), []);
  assert.deepEqual(ledgerGrowth(['f.ts:10 NAME'], ['f.ts:42 OTHER']), ['allowed: f.ts:42 OTHER']);

  // The non-list fields a ledger carries for its reader are not entries.
  assert.deepEqual(lists({ allowed: ['a'], ceiling: 3, why: 'text' }), { allowed: ['a'] });
});

test('a base to compare against is always found in CI', () => {
  // The failure mode this guards is the one that makes a growth check worthless: no base
  // ref, so every comparison below skips, and the run reads as green. contributor.yml
  // checks out with fetch-depth 2, so a run on a merge commit has its base as the first
  // parent; otherwise origin/main stands in.
  //
  // It deliberately does NOT require the base to carry the ledgers. On the pull request
  // that introduces them there is nothing to compare against, and failing there would
  // mean a ledger could never be added at all. That window closes the moment this merges.
  const base = baseRef(ROOT);
  if (!process.env.CI) return;
  assert.ok(base, 'no base ref: every comparison below would have skipped, which is not a pass');
});

for (const { path, fix } of LEDGERS) {
  test(`${path} does not grow against the branch it merges into`, (t) => {
    const base = baseRef(ROOT);
    if (!base) return t.skip('no base ref; the CI guard above is what keeps this honest');
    const before = ledgerAt(ROOT, base, path);
    if (before === null) return t.skip(`${base} has no ${path} yet`);
    const grew = ledgerGrowth(before, ledgerAt(ROOT, 'HEAD', path) ?? before);
    assert.deepEqual(grew, [],
      `this branch adds an allowance to ${path}. An entry may record an old violation; it\n`
      + `may not silence a new one — ${fix}:\n  ${grew.join('\n  ')}`);
  });
}
