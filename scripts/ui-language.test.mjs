import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import legacy from './eslint/ui-language-legacy.json' with { type: 'json' };

// The workspace rule: keep implementation detail out of the interface. Checkpoints,
// cursors, indexer hints and internal replay controls belong in logs, operator tools and
// test fixtures, not in words a trader reads. This was prose for weeks and the interface
// drifted anyway ("Indexed holders" shipped on the coin page), so it is a check now.
const INTERNAL = /\b(indexed|checkpoint|cursor|watermark|provenance|replay|backfill)\b/i;

// Three unambiguous sources of copy a person reads. Deliberately narrow: TypeScript
// generics and doc comments also sit between '>' and '<', so a loose scan reports them.
const COPY_PROP = /\b(term|label|aria-label|title|placeholder|alt|heading|empty|caption|summary)="([^"]+)"/g;
const SENTENCE = /"([A-Z][A-Za-z0-9 ,.:'’!?%$/()—-]{2,})"/g;
// JSX text between two tags on one line. Punctuation is allowed, including colons,
// slashes and brackets, so "No swaps indexed yet: refresh to check." is caught. What is
// excluded is type syntax and expressions, which are the only other things that sit
// between '>' and '<': they carry ';', '=', '{' or '}'.
const JSX_TEXT = /> *([A-Za-z][^<>{}=;]*?) *</g;
// Known gap: JSX text wrapped across several lines is not matched. Keep such copy short
// enough to sit on one line, or name it in a copy-bearing prop.

const files = execFileSync('git', ['ls-files', 'apps/web/src/**/*.tsx'], { encoding: 'utf8' })
  .split('\n').filter((file) => file && !file.endsWith('.test.tsx'));

function copyStrings(source) {
  const found = [];
  for (const [, , value] of source.matchAll(COPY_PROP)) found.push(value);
  for (const [, value] of source.matchAll(SENTENCE)) found.push(value.trim());
  for (const [, value] of source.matchAll(JSX_TEXT)) found.push(value.trim());
  return [...new Set(found.filter(Boolean))];
}

test('the interface says nothing about indexers, checkpoints or cursors', () => {
  const offences = [];
  for (const file of files) {
    for (const value of copyStrings(readFileSync(file, 'utf8'))) {
      if (!INTERNAL.test(value)) continue;
      if (legacy.includes(`${file}:${value}`)) continue;
      offences.push(`${file}: ${JSON.stringify(value)}`);
    }
  }
  assert.deepEqual(offences, [], `internal vocabulary in user-facing copy:\n  ${offences.join('\n  ')}`);
});

test('this check can see a violation when there is one', () => {
  assert.ok(copyStrings('<Stat term="Indexed holders">1</Stat>').some((value) => INTERNAL.test(value)));
  assert.ok(copyStrings('<p aria-label="Replay controls">x</p>').some((value) => INTERNAL.test(value)));
  assert.ok(copyStrings('<p>No swaps indexed yet</p>').some((value) => INTERNAL.test(value)));
  // punctuation must not hide a violation
  assert.ok(copyStrings('<p>No swaps indexed yet: refresh to check.</p>').some((v) => INTERNAL.test(v)));
  assert.ok(copyStrings('<p>Holders (indexed) / total</p>').some((v) => INTERNAL.test(v)));
  assert.ok(!copyStrings('<Stat term="Holders">1</Stat>').some((value) => INTERNAL.test(value)));
  // type syntax and doc comments are not copy
  assert.ok(!copyStrings('const x: ReadonlyMap<string, Checkpoint> = new Map();').some((v) => INTERNAL.test(v)));
  assert.ok(!copyStrings('function f(): Promise<Checkpoint> { return g(); }').some((v) => INTERNAL.test(v)));
  assert.ok(!copyStrings('type T = Map<string, Cursor>;').some((v) => INTERNAL.test(v)));
  assert.ok(!copyStrings('/** a checkpoint the read must reach */').some((v) => INTERNAL.test(v)));
});

test('the allow list only shrinks: sorted, and every entry is still in its file', () => {
  assert.deepEqual(legacy, [...legacy].sort(), 'keep ui-language-legacy.json sorted');
  for (const entry of legacy) {
    const file = entry.slice(0, entry.indexOf(':'));
    const value = entry.slice(entry.indexOf(':') + 1);
    assert.ok(
      copyStrings(readFileSync(file, 'utf8')).includes(value),
      `${entry} is gone: remove it from ui-language-legacy.json`,
    );
  }
});
