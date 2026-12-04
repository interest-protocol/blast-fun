import assert from 'node:assert/strict';
import test from 'node:test';
import ledger from './eslint/ui-language-legacy.json' with { type: 'json' };
import { copyFiles, isCopy, jsxText, namesPlumbing, violations, WORD } from './eslint/ui-language.mjs';

// What the ledger holds today, and why each kind is allowed to stay:
//   - the privacy and terms pages, which name third-party indexers as infrastructure;
//   - thrown invariants in the chart and stream models, which a trader never sees;
//   - vesting checkpoints, which are a product concept and the user's own word.
// Reason codes and query keys ("indexer-lag", "indexed-pool-trades") used to be ledgered
// too. They are not copy, so the lint now tells them apart by shape instead — an
// identifier has no spaces in it — and twelve entries left the ledger with no copy change.
// It only shrinks, and CEILING is what makes that true rather than merely stated: without
// a cap, an entry silenced a new violation exactly as easily as it recorded an old one.
const CEILING = 14;

test('no screen names a checkpoint, cursor, indexer, watermark, backfill or replay', () => {
  const unledgered = violations().filter((hit) => !ledger.includes(hit));
  assert.equal(unledgered.length, 0,
    'copy naming our plumbing. Say what the trader gets instead ("Live data is behind"):\n  '
    + unledgered.join('\n  '));
});

test('the ledger is capped, so an exception cannot be a parking space', () => {
  assert.ok(ledger.length <= CEILING,
    `the ledger holds ${ledger.length} entries, over its ceiling of ${CEILING}. Fix the copy,\n`
    + 'or argue the ceiling up in review. Lower it when entries go; never raise it quietly.');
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
    // Words after an expression. Reading only what followed `>` missed every one of these.
    '<p>{count} trades indexed</p>',
    // A keyword mid-sentence. An unanchored `\b(return|let|await)\b` exempted all three.
    '<p>Your return updates once indexing catches up.</p>',
    'const m = "Please let the indexer catch up before trading.";',
    'const m2 = "Trades await the next checkpoint";',
    '<p>Waiting for a new Sui checkpoint</p>',
    // A brace-wrapped copy prop, and a prop name outside the first fixed list.
    '<Row label={"Checkpoint"} />',
    'const r = { ariaLabel: "Checkpoint" };',
    'const r2 = { subtitle: "Replay the last cursor" };',
    // A label in a pair array, with no copy prop to mark it as a surface.
    'const rows = [["Checkpoint", value]];',
    // Vocabulary that was missing: the verb, and the indexer's own service name.
    'const s = "the database indexes another deployment";',
    'const f = "Reading the launch fees from blast-infra";',
    // The shapes this codebase writes copy in. Every one of these was exempt, because an
    // exclusion meant for code fired on it. A quoted literal is a string by
    // construction, so a keyword, a dash or an operator inside it tells us nothing about
    // whether a trader reads it — and the reason maps here are written in lower case,
    // which is exactly where a keyword opening lands.
    "const r = { reason: 'do not refresh; the indexer is catching up' };",
    "const r = { reason: 'await the next checkpoint, then try again' };",
    'const m = "— indexing is behind the chain";',
    'const m = "Trades && fees are replayed later";',
    // An interpolation carried a member path and a call, and each exempted the sentence
    // around it. The words are what is left once the braces are gone.
    'const m = `Updated ${state.view.name} — indexing is behind`;',
    'const m = `Updated ${at.toLocaleTimeString()}. The indexer is behind.`;',
    // The same openings in a JSX run, which IS raw source: three or more words with no
    // statement punctuation is a sentence, whatever word it starts with.
    '<p>default fees apply while indexing catches up with the chain</p>',
    '<p>as soon as indexing catches up your balance will be right</p>',
    // Short runs after an expression. "Under three words" used to be enough on its own to
    // call a run code, and then any non-letter opening exempted it — so every label this
    // app writes after a value was invisible, which is about half the short runs in the
    // tree. A bullet, a bracket, a percent sign and a digit all open a label.
    '<span>{venue} (indexed)</span>',
    '<span> · Indexed</span>',
    '<span>{label} · Replay</span>',
    '<span>{pct}% indexed</span>',
    '<p>{count} (indexed by {source})</p>',
    '<td>new checkpoint</td>',
    '<small>in replay</small>',
    // A group opening is not a statement: six words inside parentheses is a sentence.
    '<small>(as of the last checkpoint we saw {n})</small>',
    // Capitals are words. The count only matched a lower-case tail, so a shouted label
    // counted as no words at all and never reached the copy bar.
    'const t = "INDEXER LAG";',
    // A keyword opening with a parenthesis later in the sentence. Taking a parenthesis
    // anywhere as evidence of a call exempted this.
    '<p>new holders (indexed) today</p>',
  ];
  for (const line of cases) assert.ok(namesPlumbing(line), `missed: ${line}`);
});

test('it reads a sentence that spans lines, which is how most JSX copy is written', () => {
  // The shape this check was blind to, and the reason it reported nothing for about two
  // hundred lines of prose: JSX text between two tags, on its own line.
  const screen = [
    '      <p className="sr" id={about}>',
    '        Bounded sample: the top {n} returned backers. Shares use the',
    '        indexed raise; this is not a complete wallet list.',
    '      </p>',
  ].join('\n');
  const hits = jsxText(screen).filter((run) => WORD.test(run) && isCopy(run, 'jsx'));
  assert.equal(hits.length, 1, `expected one hit across the lines, got ${hits.length}`);
  // The line scan alone cannot see it: neither line carries the whole sentence.
  assert.ok(screen.split('\n').every((line) => !namesPlumbing(line)),
    'this fixture no longer tests the across-lines path');

  // A comment is not copy, even when it spans lines the same way.
  assert.deepEqual(jsxText('<p>\n  {/* the indexer is behind */}\n</p>')
    .filter((run) => WORD.test(run)), []);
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
    // The shapes that appeared once a semicolon was allowed through the JSX run, so that
    // real copy ("delayed; recent trades may be missing") could be read at all.
    'type Props = { checkpoint: number; cues: ReadonlyMap<string, string> };',
    'function f(at: number, cursor: string, outcome: PageOutcome) { return g(at); }',
    'const v = state.view.snapshot.checkpoint ? view : state.newer;',
    'export const BROWSER_V1_ORIGIN = "https://blast-infra.invalid";',
    // A query key reads as a word and a value. Only a query string with a scheme in
    // front of it used to be excluded.
    'const path = "trades?cursor=abc&limit=20";',
    // A plumbing word inside an interpolation is a variable name, not words on a screen.
    'const key = `m:${frame.cursor}`;',
    // An identifier, not a sentence: one token, no spaces. The count used to split on the
    // hyphen and read two words, which put ten reason codes and query keys in the ledger.
    "const r = { reason: 'indexer-lag' };",
    'const k = { queryKey: "indexed-pool-trades" };',
    'const d = { "data-cursor-mounting": true };',
    // A ternary arm, which ends where the code continues. It was ledgered as copy.
    'setShown((c) => (c.figures.checkpoint > figures.checkpoint ? current : next));',
    // A condition, whose run opens with a keyword and a parenthesis.
    'if (frame.checkpoint > seen) { apply(frame); }',
    // A type annotation inside a group: a statement's punctuation, so the group is code.
    'function read(value: T, checkpoint: number | undefined): T { return value; }',
    // The parameter and type lists that a JSX run reads the middle of. Each starts with
    // a comma or an unclosed parenthesis and annotates a name, which is why the opening
    // is trusted here and not in a sentence.
    'function f(at: number, cursor: string, outcome: PageOutcome): T { return g(at); }',
    'function read(value: T, checkpoint: number | undefined): T { return value; }',
    'if (frame.checkpoint > seen) { apply(frame); }',
  ];
  for (const line of cases) assert.ok(!namesPlumbing(line), `false positive on: ${line}`);
});
