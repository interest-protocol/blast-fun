import assert from 'node:assert/strict';
import test from 'node:test';
import ledger from './eslint/ui-language-legacy.json' with { type: 'json' };
import { copyFiles, namesPlumbing, violations } from './eslint/ui-language.mjs';

// What the ledger holds today, and why each kind is allowed to stay:
//   - the privacy and terms pages, which name third-party indexers as infrastructure;
//   - reason codes and query keys ("indexer-lag", "indexed-pool-trades"), which are
//     identifiers on the wire, not words on a screen;
//   - cache keys and API paths built from a cursor;
//   - thrown invariants in the chart and stream models, which a trader never sees;
//   - vesting checkpoints, which are a product concept and the user's own word.
// It only shrinks. A new entry needs a reason in the commit that adds it.

test('no screen names a checkpoint, cursor, indexer, watermark, backfill or replay', () => {
  const unledgered = violations().filter((hit) => !ledger.includes(hit));
  assert.equal(unledgered.length, 0,
    'copy naming our plumbing. Say what the trader gets instead ("Live data is behind"),\n'
    + 'or add the entry to ui-language-legacy.json and say why in the commit:\n  '
    + unledgered.join('\n  '));
});

test('the lint reads real files, so it cannot pass by scanning nothing', () => {
  const files = copyFiles();
  assert.ok(files.length > 500, `only ${files.length} copy files found; the pathspec is wrong`);
  assert.ok(files.includes('apps/web/src/components/social/coin-home/sources.tsx'),
    'a known screen is missing from the scan');
});

test('the ledger only shrinks: sorted, no duplicates, every entry still a real violation', () => {
  assert.deepEqual(ledger, [...ledger].sort(), 'keep ui-language-legacy.json sorted');
  assert.equal(new Set(ledger).size, ledger.length, 'no duplicate ledger entries');
  const current = new Set(violations());
  const gone = ledger.filter((entry) => !current.has(entry));
  assert.equal(gone.length, 0,
    `fixed already: remove from ui-language-legacy.json:\n  ${gone.join('\n  ')}`);
});

test('it catches the shapes copy actually takes', () => {
  const cases = [
    'const a = { empty: "No indexed holders" };',
    '<p>Trade indexing is delayed; recent trades may be missing.</p>',
    'const note = `Activity is delayed. Indexing is ${n} min behind, sorry.`;',
    "const r = { reason: 'the indexer is behind the chain' };",
    '<span>The index is catching up with this launch now</span>',
    '<p>Showing the last indexed balances for you {count}</p>',
    'const t = { label: "Checkpoint vesting" };',
    'const h = "Choose 1–256 checkpoints.";',
    '<p>Holders (indexed) / total</p>',
    // An apostrophe in a single-quoted string: the literal used to stop at the backslash.
    "const warning = 'The indexer isn\\'t ready.';",
    // JSX text is a copy surface, so one word on it is still copy.
    '<span>Checkpoint</span>',
  ];
  for (const line of cases) assert.ok(namesPlumbing(line), `missed: ${line}`);
});

test('it leaves code, paths and loop counters alone', () => {
  const cases = [
    'function f(): Promise<Checkpoint> { return g(); }',
    'type T = Map<string, Cursor>;',
    'import { cursor } from "@blast/core/modules/launchpad-contract/cursor.ts";',
    'const label = `Recipient ${index + 1}`;',
    'el.style.zIndex = "75";',
    'const n = items.findIndex((item) => item.id === id);',
    // Type syntax: `> ... <` reads the middle of a conditional type as if it were JSX.
    'type T = Promise<X> extends Checkpoint ? Promise<Y> : never;',
    // A query string, not a sentence. Allowing escapes inside a literal exposed this.
    'const url = `${ENDPOINT}?${new URLSearchParams({ q, group, cursor })}`;',
  ];
  for (const line of cases) assert.ok(!namesPlumbing(line), `false positive on: ${line}`);
});
