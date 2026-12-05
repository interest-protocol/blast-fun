import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import tsParser from '@typescript-eslint/parser';
import { Linter } from 'eslint';
import ledger from './eslint/ui-language-legacy.json' with { type: 'json' };
import { letterWords, readsAsCopy, uiLanguage, WORD } from './eslint/ui-language.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// What the ledger holds today, and why each kind is allowed to stay:
//   - the privacy and terms pages, which name third-party indexers as infrastructure;
//   - thrown invariants in the chart and stream models, which a trader never sees;
//   - vesting checkpoints, which are a product concept and the user's own word.
// It only shrinks, and CEILING is what makes that true rather than merely stated: without
// a cap, an entry silenced a new violation exactly as easily as it recorded an old one.
const CEILING = 14;

/** The rule as `npm run lint` runs it, on one snippet or file. */
function lint(code, filename = 'apps/web/src/components/Probe.tsx', options = []) {
  return new Linter().verify(code, [{
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: { parser: tsParser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { 'blast-text': { rules: { 'ui-language': uiLanguage } } },
    rules: { 'blast-text/ui-language': ['error', ...options] },
  }], { filename });
}

/** What the rule reports with every exemption off. */
const unexempt = (code, filename) => lint(code, filename, [{ ledger: false }])
  .map((message) => /on screen: "(.*?)"\. Say what the trader/s.exec(message.message)?.[1] ?? message.message);

const said = (code, filename) => lint(code, filename)
  .map((message) => /on screen: "(.*?)"\. Say what the trader/s.exec(message.message)?.[1] ?? message.message);

test('the rule is the one eslint runs, registered on the files that hold copy', () => {
  // A rule nothing runs does not hold, which is this whole change. It is wired in
  // non-web.mjs rather than invoked by this test, so the test cannot be the only caller.
  const config = readFileSync(join(ROOT, 'scripts/eslint/non-web.mjs'), 'utf8');
  assert.match(config, /import \{ uiLanguage \} from "\.\/ui-language\.mjs";/);
  assert.match(config, /"blast-text\/ui-language": "error"/);
  assert.match(config, /"apps\/web\/src\/\*\*\/\*\.tsx"/);
  // `.ts` as well: the error maps that build a screen's copy are plain modules.
  assert.match(config, /"apps\/web\/src\/\*\*\/\*\.ts"/);
});

test('the ledger is capped, so an exception cannot be a parking space', () => {
  assert.ok(ledger.length <= CEILING,
    `the ledger holds ${ledger.length} entries, over its ceiling of ${CEILING}. Fix the copy,\n`
    + 'or argue the ceiling up in review. Lower it when entries go; never raise it quietly.');
  assert.deepEqual(ledger, [...ledger].sort(), 'keep the ledger sorted');
  assert.equal(new Set(ledger).size, ledger.length, 'no duplicate entries');
});

test('every ledger entry is still a real violation of the rule', () => {
  // An entry that no longer applies is an exemption for whatever lands in that file next.
  // Each is re-derived by running the rule over the file it names, which is why this reads
  // real sources rather than trusting the list.
  const byFile = new Map();
  for (const entry of ledger) {
    const split = entry.indexOf(':');
    const file = entry.slice(0, split);
    byFile.set(file, [...(byFile.get(file) ?? []), entry.slice(split + 1)]);
  }
  const stale = [];
  for (const [file, texts] of byFile) {
    const reported = new Set(unexempt(readFileSync(join(ROOT, file), 'utf8'), file));
    for (const text of texts) if (!reported.has(text)) stale.push(`${file}:${text}`);
  }
  assert.deepEqual(stale, [],
    `fixed already: remove from ui-language-legacy.json:\n  ${stale.join('\n  ')}`);
  assert.ok(byFile.size >= 5, 'the entry check read almost no files');
});

test('JSX text is copy by construction, whatever punctuation surrounds it', () => {
  // Every one of these was missed by a version of this check that read source as text, and
  // the first ten were caught by the version before THAT: a character-level rule closed the
  // shapes a review cited and opened others, four rounds running. The parser ends it.
  const cases = [
    // Round four missed these; round three caught them.
    '<span>Indexer lag ({seconds}s)</span>',
    '<span>Replay ({n})</span>',
    '<p>Indexing is behind, {name}</p>',
    '<p>Trades are still being indexed, {count} so far</p>',
    '<p>{name}, your trades are still being indexed</p>',
    '<p>{count}: trades indexed so far today</p>',
    '<span>Checkpoint [{n}]</span>',
    '<p>Waiting on the indexer ({pct}% done)</p>',
    '<p>The launch is now {state}. The indexer may take a moment to catch up.</p>',
    '<p>Indexed so far, {perWallet}</p>',
    // Round three missed these; round four caught them. A label after a value.
    '<span>{venue} (indexed)</span>',
    '<span> · Indexed</span>',
    '<span>{pct}% indexed</span>',
    '<p>{count} (indexed by {source})</p>',
    '<td>new checkpoint</td>',
    '<small>in replay</small>',
    '<small>(as of the last checkpoint we saw {n})</small>',
    '<p>new holders (indexed) today</p>',
    // Keyword openings, which every text version treated as evidence of code.
    '<p>default fees apply while indexing catches up with the chain</p>',
    '<p>as soon as indexing catches up your balance will be right</p>',
    '<p>Your return updates once indexing catches up.</p>',
    // Copy across lines is one node now, so there is no run to stitch together.
    '<p>\n  Bounded sample: the top {n} backers. Shares use the\n  indexed raise.\n</p>',
  ];
  for (const jsx of cases) {
    assert.ok(lint(`const x = <div>${jsx}</div>;`).length > 0, `missed: ${jsx}`);
  }
});

test('a copy prop is read by someone whatever it says; a reason code is not', () => {
  for (const code of [
    '<Badge label="indexing" />', '<Badge label="Indexing…" />', '<Row label="Indexed:" />',
    '<Tip tooltip="Indexed ✓" />', '<input placeholder="Checkpoint #" />',
    '<Row label={"Checkpoint"} />',
  ]) assert.ok(lint(`const x = ${code};`).length > 0, `missed: ${code}`);

  for (const code of [
    'const r = { ariaLabel: "Checkpoint" };',
    'const r = { subtitle: "Replay the last cursor" };',
    "const r = { reason: 'do not refresh; the indexer is catching up' };",
    "const r = { reason: 'await the next checkpoint, then try again' };",
    "const r = { reason: 'note: indexing is behind the chain' };",
  ]) assert.ok(lint(code, 'apps/web/src/lib/copy.ts').length > 0, `missed: ${code}`);

  // An identifier on the wire, not words on a screen. One token, joined by a separator.
  for (const code of [
    "const r = { reason: 'indexer-lag' };",
    'const k = { queryKey: "indexed-pool-trades" };',
    'const d = { "data-cursor-mounting": true };',
    "const r = { reason: 'no-checkpoint' };",
  ]) assert.deepEqual(said(code, 'apps/web/src/lib/codes.ts'), [], `false positive: ${code}`);
});

test('a bare literal is judged on its own text, which is all a string ever is', () => {
  for (const code of [
    'const a = { empty: "No indexed holders" };',
    'const m = "Please let the indexer catch up before trading.";',
    'const m2 = "Trades await the next checkpoint";',
    'const h = "Choose 1–256 checkpoints.";',
    'const t = "INDEXER LAG";',
    'const s = "the database indexes another deployment";',
    'const f = "Reading the launch fees from blast-infra";',
    'const m3 = "— indexing is behind the chain";',
    'const m4 = "Trades && fees are replayed later";',
    "const warning = 'The indexer isn\\'t ready.';",
  ]) assert.ok(lint(code, 'apps/web/src/lib/copy.ts').length > 0, `missed: ${code}`);

  // A template literal's expressions are not its text, so there is nothing to strip.
  for (const code of [
    'const m = `Updated ${state.view.name} — indexing is behind`;',
    'const m = `Updated ${at.toLocaleTimeString()}. The indexer is behind.`;',
    'const note = `Activity is delayed. Indexing is ${n} min behind, sorry.`;',
  ]) assert.ok(lint(code, 'apps/web/src/lib/copy.ts').length > 0, `missed: ${code}`);
});

// A static `+` chain has one value and is judged as one. It had no test at all, which is
// how a wrong guard survived: the chain used to fall silent whenever an operand merely
// HELD a banned word, so `'checkpoint' + ' reached'` reported nowhere — the chain
// suppressed itself for the operand's sake, and the operand, one lower-case word on its
// own, was never copy. The question is whether the operand actually reports.
test('a concatenation is judged as the one value it has, and reported once', () => {
  // Split so that no operand holds the word, which is the shape the chain exists for.
  assert.deepEqual(unexempt('const m = "check" + "point is behind";', 'apps/web/src/lib/copy.ts'),
    ['checkpoint is behind']);

  // The hole: the word is whole in an operand that is not copy by itself.
  assert.deepEqual(unexempt('const m = "checkpoint" + " is behind";', 'apps/web/src/lib/copy.ts'),
    ['checkpoint is behind']);

  // Where the operand is copy on its own, the chain still wins: the message quotes the
  // sentence on screen and not the fragment that happens to carry the word.
  assert.deepEqual(unexempt('const m = "Checkpoint" + " is behind";', 'apps/web/src/lib/copy.ts'),
    ['Checkpoint is behind']);

  // A run-time operand is read as a gap, so this chain's text is `checkpoint` and a
  // trailing space. It says nothing because one lower-case word is not copy on its own —
  // not because the chain declined to read it. An earlier comment here said the chain had
  // "no one text to judge", which stopped being true the moment the gap was introduced.
  assert.deepEqual(unexempt('const m = "checkpoint " + n;', 'apps/web/src/lib/copy.ts'), []);
  // ...and between tags, where position decides instead of the sentence test, it reports.
  assert.deepEqual(unexempt('const a = <p>{"checkpoint " + n}</p>;', 'apps/web/src/components/P.tsx'),
    ['checkpoint'], 'the same chain is copy where its position says so');

  // Three operands, and still one report.
  assert.deepEqual(unexempt('const m = "check" + "point" + " is behind";', 'apps/web/src/lib/copy.ts'),
    ['checkpoint is behind']);

  // `a + b + c` nests as `(a + b) + c`, so the inner pair is a static chain too and reads
  // as copy on its own. The whole value is the one thing on screen, so only the top of a
  // chain is judged — otherwise one sentence reports twice, once truncated.
  assert.deepEqual(unexempt('const m = "indexer is" + " behind" + " now";', 'apps/web/src/lib/copy.ts'),
    ['indexer is behind now']);

  // And a concatenation with no plumbing word in it stays quiet.
  assert.deepEqual(unexempt('const m = "No holders" + " yet";', 'apps/web/src/lib/copy.ts'), []);

  // A run-time operand is a gap in the text, not a reason to stop reading it. Judging
  // only a chain that is static all through gave the word straight back: one `+ n`
  // anywhere made the whole chain invisible, including between tags, where it is rendered.
  assert.deepEqual(unexempt('const m = "checkpoint" + " is behind by " + n;', 'apps/web/src/lib/copy.ts'),
    ['checkpoint is behind by']);
  assert.deepEqual(unexempt('const a = <p>{"check" + "point is behind by " + n}</p>;', 'apps/web/src/components/P.tsx'),
    ['checkpoint is behind by'],
    'a word split across adjacent operands must survive a gap elsewhere in the chain');
  assert.deepEqual(unexempt('const m = n + " blocks: " + "checkpoint" + " is behind";', 'apps/web/src/lib/copy.ts'),
    ['blocks: checkpoint is behind'],
    'a gap at the start does not hide what follows it');

  // The gap goes where the run-time operand is, and nowhere else. Separating every
  // operand instead read `"check" + "point…"` as `check point…`, losing the word.
  assert.deepEqual(unexempt('const m = "check" + "point is behind";', 'apps/web/src/lib/copy.ts'),
    ['checkpoint is behind']);

  // A chain with nothing static in it has no text to judge.
  assert.deepEqual(unexempt('const m = a + b;', 'apps/web/src/lib/copy.ts'), []);

  // ...and the gap must be a gap, not nothing: gluing the text across a run-time operand
  // invents a word nobody sees. `"check" + n + "point is behind"` renders as
  // `check<n>point is behind`, which is not the word `checkpoint`.
  assert.deepEqual(unexempt('const m = "check" + n + "point is behind";', 'apps/web/src/lib/copy.ts'), [],
    'a run-time operand between two halves does not make them one word');

  // A template literal is an operand like any other. With nothing to interpolate it has
  // one static value, so the chain reads straight through it...
  assert.deepEqual(unexempt('const m = `Checkpoint` + " is behind";', 'apps/web/src/lib/copy.ts'),
    ['Checkpoint is behind'],
    'a static template operand is part of the chain\u2019s one value');

  // ...and with something to interpolate, its quasis are still its text and only `${…}`
  // is a gap. Treating the whole template as a gap lost every word in it, so
  // a chain of `"indexer "` and a template holding `lag ${seconds}s` said nothing, while
  // the same words written as one template reported: the chain fix stopped at exactly the
  // kind of operand it was for.
  for (const [code, reported] of [
    ['const m = "indexer lag " + seconds + "s";', 'indexer lag s'],
    ['const m = `indexer lag ${seconds}s`;', 'indexer lag s'],
    ['const m = "indexer " + `lag ${seconds}s`;', 'indexer lag s'],
    ['const m = "checkpoint " + `${n} behind`;', 'checkpoint behind'],
    ['const m = "check" + `point is ${n} behind`;', 'checkpoint is behind'],
  ]) {
    assert.deepEqual(unexempt(code, 'apps/web/src/lib/copy.ts'), [reported],
      `a template operand is text: ${code}`);
  }

  // And it is still an operand the chain has spoken for. Silencing only the STATIC
  // operands let this report twice: once for the sentence, once for the template in it.
  assert.deepEqual(
    unexempt('const m = "indexer is behind" + ` ${n} checkpoint ago`;', 'apps/web/src/lib/copy.ts'),
    ['indexer is behind checkpoint ago'],
    'a reporting chain speaks for every operand, not only the static ones');

  // Where the WHOLE value is not copy but an operand is, the operand still reports: a
  // chain only speaks for its operands when it has something to say. `var(--…)` and
  // `calc(…)` are the shapes that make a value stop reading as a sentence, so they are
  // what puts the chain and its operand on opposite sides of the question.
  for (const css of ['var(--gap)', 'calc(1px)']) {
    assert.deepEqual(
      unexempt(`const s = "Indexing is behind" + " ${css}";`, 'apps/web/src/lib/copy.ts'),
      ['Indexing is behind'],
      `the operand must still report beside ${css}`);
  }
});

// A string is rarely the prop's direct child. `label={busy ? 'Indexing…' : 'Live'}` is
// the commonest way a status label is written in this tree, and testing only the direct
// parent dropped every one of these to the word count, where a short label passes.
test('copy keeps its position through whatever expression wraps it', () => {
  for (const code of [
    'const x = <Badge label={busy ? "indexing\u2026" : "live"} />;',
    'const x = <Badge label={busy && "indexing\u2026"} />;',
    'const x = <Badge label={fallback || "indexing\u2026"} />;',
    'const x = <Badge label={"re" + "indexing"} />;',
    'const x = <Badge label={("indexing\u2026") as string} />;',
    'const x = <Badge label={`re-indexing`} />;',
    'const r = { label: busy ? "Indexing\u2026" : "Live" };',
    'const r = { detail: busy ? "cursor is behind" : "ok" };',
  ]) assert.ok(lint(code).length > 0, `missed: ${code}`);

  // Under a JSX attribute the value is rendered, so a hyphen does not make it a code.
  for (const code of [
    'const x = <Badge label="re-indexing" />;',
    'const x = <Badge label="checkpoint_1" />;',
  ]) assert.ok(lint(code).length > 0, `missed: ${code}`);

  // The climb must not cost the wire-code exclusion under an object key.
  for (const code of [
    "const r = { reason: busy ? 'indexer-lag' : 'no-cursor' };",
    "const r = { reason: fallback || 'indexer-lag' };",
  ]) assert.deepEqual(said(code, 'apps/web/src/lib/codes.ts'), [], `false positive: ${code}`);
});

// Tailwind's `cursor-pointer` is the mouse pointer. Before this, a class list went to the
// sentence test like any other string, so two utilities with one of our words among them
// read as copy and the rule asked a CSS utility to say something else to the trader.
test('a class list is read by the style sheet, not by a trader', () => {
  for (const code of [
    'const x = <div className="flex cursor-pointer" />;',
    'const x = <div class="flex cursor-pointer" />;',
    'const x = <Row rowClassName="gap-2 cursor-not-allowed" />;',
    'const x = <Item itemClass="flex cursor-grab" />;',
    'const x = <Menu triggerClassName="w-full cursor-pointer" />;',
    'const x = <div className={cx("flex cursor-pointer", open && "ring")} />;',
    'const x = <div className={clsx(busy ? "flex cursor-wait" : "gap-2 cursor-pointer")} />;',
    // The joiner's arguments are class lists wherever the call sits, so it does not
    // depend on finding the attribute above it.
    'const c = cx("flex cursor-pointer", "gap-2 cursor-grab");',
  ]) assert.deepEqual(said(code), [], `false positive: ${code}`);

  // The exemption is the POSITION of that one string, not the element around it.
  assert.deepEqual(
    said('const x = <div className="flex cursor-pointer">The indexer is behind</div>;'),
    ['The indexer is behind'],
    'copy between the tags still reports');
  assert.deepEqual(
    said('const x = <div className={cx("cursor-pointer")} title="Indexing\u2026" />;'),
    ['Indexing\u2026'],
    'a copy prop on the same element still reports');

  // The shapes the first version of this exemption did not reach. A review found all four
  // still reporting, which is the same false alarm one node over — and the rule for an
  // asset fix applies to a lint rule too: cover the class, not the line that was flagged.
  for (const code of [
    'const x = <List classes={{ row: "gap-2 cursor-pointer" }} />;',
    'const x = <div className={cx({ "flex cursor-pointer": open })} />;',
    'const x = <div className={clsx(["flex cursor-pointer"])} />;',
    'const r = { className: "flex cursor-pointer" };',
    'const r = { rowClassName: busy ? "flex cursor-wait" : "gap-2 cursor-pointer" };',
    'const x = <div className={cx("flex", ["gap-2 cursor-grab"], { "cursor-pointer": on })} />;',
  ]) assert.deepEqual(said(code), [], `false positive: ${code}`);

  // And it is only class lists: every other attribute outside COPY_KEY keeps the sentence
  // test, which is what catches a plumbing sentence nobody thought to name a copy prop.
  for (const code of [
    'const x = <Alert error="The indexer is behind the chain" />;',
    'const x = <Toast banner="Replaying your trades" />;',
  ]) assert.ok(lint(code).length > 0, `missed: ${code}`);

  // The gate on the joiner's NAME was unpinned in the one direction that hides copy:
  // exempting every call's arguments left all thirteen tests green while these four went
  // silent. A call is not a class list because it is a call.
  for (const code of [
    'const x = toast("The indexer is behind the chain");',
    'const x = setError("Indexing is behind");',
    'const x = t("Replaying your trades");',
    'const x = notify.error("The indexer is behind the chain");',
    'const x = styles.cx("The indexer is behind the chain");',
  ]) assert.ok(lint(code).length > 0, `missed: ${code}`);

  // Where the walk STOPS is load-bearing, and a mutation that never stopped it left every
  // other test green. Once it can pass a node that is not a container, a sentence anywhere
  // under a joiner call or a class attribute is exempt however it got there.
  for (const code of [
    'const x = cx("flex", label("The indexer is behind the chain"));',
    'const x = <div className={label("The indexer is behind the chain")} />;',
    'const x = <div className={cx("flex", t("Replaying your trades"))} />;',
  ]) assert.ok(lint(code).length > 0, `missed: ${code}`);

  // And the end of the attribute name is where the question is asked, so a name that
  // merely CONTAINS the letters is not a class list.
  for (const code of [
    'const x = <Row classifier="The indexer is behind the chain" />;',
    'const x = <Row classroom="Replaying your trades" />;',
  ]) assert.ok(lint(code).length > 0, `missed: ${code}`);

});

test('a key ending in `class` is our own word for a variant, not a class list', () => {
  // A KEY ending in those letters is how our own code names a variant or a severity, and
  // reading the end of it hid every one of these. Each reported before the walk existed
  // and reported nothing after it: the widening was silent, which is the direction that
  // matters. `errorClass` is 75 lines of `apps/workers/src` and none of it is CSS.
  for (const code of [
    'const row = { errorClass: "The indexer is behind the chain" };',
    'const row = { assetClass: "Indexed funds" };',
    'function Badge({ assetClass = "Indexed funds" }) {}',
    // A copy key under a class-ish one: the title is a title, whatever the map is called.
    'const tiers = { firstClass: { title: "Replaying your trades" } };',
    'const school = { classes: [{ title: "Indexing 101" }] };',
    'const x = <Card subclass={{ note: "The indexer is behind the chain" }} />;',
    // Nothing above says these are classes: a class MAP is named exactly, and `subclass`
    // is not one of those names. Reading the END of the attribute excused the object.
    'const x = <Card subclass={{ row: "The indexer is behind the chain" }} />;',
    // A computed key is a variable. Its NAME is not a promise about the key it produces,
    // and reading `.name` off it took the spelling of the identifier for the key.
    'const m = { [className]: "The indexer is behind the chain" };',
  ]) assert.ok(lint(code).length > 0, `missed: ${code}`);

  // And the spellings a class list really does have as a key, which is what keeps the
  // narrowing honest rather than a retreat to `className` alone.
  for (const code of [
    'const r = { classes: { row: "flex cursor-pointer" } };',
    'const r = { ["className"]: "flex cursor-pointer" };',
    'const r = { triggerClassNames: "flex cursor-pointer" };',
  ]) assert.deepEqual(said(code), [], `false positive: ${code}`);

});

test('a class map is one level of string values, not a tree of data', () => {
  // The leftover of the key narrowing, in the two spellings that really ARE class-list
  // names. A class map is `{ slot: string }`, so an ARRAY on the way up says this is a list
  // of data and the name above it is a word again. Without that, the name alone decided and
  // every one of these was silent while naming an asset class or a school class.
  for (const code of [
    'const asset = { class: "Indexed funds" };',
    'const asset = { symbol: "X", class: { name: "Indexed funds" } };',
    'const filters = { classes: ["Indexed funds", "Stable coins"] };',
    'const school = { classes: [{ name: "Indexing 101 basics" }] };',
    'const x = <Picker classes={[{ name: "Indexed funds" }]} />;',
  ]) assert.ok(lint(code).length > 0, `missed: ${code}`);

  // A joiner's array argument is untouched by that, because a joiner answers first.
  for (const code of [
    'const x = <div className={clsx(["flex cursor-pointer"])} />;',
    'const x = <div className={cx("flex", ["gap-2 cursor-grab"], { "cursor-pointer": on })} />;',
  ]) assert.deepEqual(said(code), [], `false positive: ${code}`);

  // A computed key is read by its literal on BOTH sides of the question, so a variable
  // named `title` no longer makes its value copy by position. The string falls back to the
  // sentence test, which is the honest default rather than a silence: one word stays quiet
  // and a sentence still reports.
  assert.deepEqual(said('const m = { [title]: "indexing" };'), []);
  assert.ok(lint('const m = { [title]: "The indexer is behind the chain" };').length > 0);

});

test('a class map\u2019s slots keep the contract whatever a copy prop calls them', () => {
  // A class MAP's slots are named with exactly the words a copy prop uses. Eight of the
  // nine names in the loop below are in COPY_KEY — that is a count of this fixture, not a
  // survey of the tree — so making a reader key end the walk reported every one of them
  // as copy. In the tree itself the overlap is narrower. Our own class maps hold seven
  // slot names — `panel`, `heading` and `terms` in the presale rail's loading route,
  // `list` and `row` in BackedPresales, `content` and `title` in Toasts — and three of
  // those seven are copy keys. (The day picker in ScheduleField adds about twenty more,
  // none of them a copy key.) The rule the loop
  // pins is OURS, not a library's: every value in a class map is a class list whatever the
  // slot is called. The object key form deliberately does NOT get that, which is what
  // keeps the `classes: [{ title }]` case above reported.
  for (const slot of ['heading', 'title', 'label', 'summary', 'content', 'caption',
    'legend', 'footer', 'root']) {
    const code = `const x = <Accordion classes={{ ${slot}: "flex cursor-pointer" }} />;`;
    assert.deepEqual(said(code), [], `false positive: ${code}`);
  }
  for (const code of [
    'const x = <Menu classNames={{ content: "flex cursor-pointer", label: "gap-2 cursor-default" }} />;',
    // Including a one-token value, which under a copy key only an identifier is excused.
    'const x = <DayPicker classNames={{ footer: "flex cursor-pointer", caption: "cursor" }} />;',
  ]) assert.deepEqual(said(code), [], `false positive: ${code}`);
  // And the cost of giving that contract to the ATTRIBUTE only, stated as a test rather
  // than left in a comment: the same map reached through a plain object key reports.
  assert.ok(lint('const slots = { classNames: { title: "flex cursor-pointer" } };').length > 0);

  // A class map is ONE level with string values, so a second object level is data by the
  // same argument the array rule rests on. Giving the attribute its say at any depth
  // silenced the first two of these, and the third and fourth had been silent for longer.
  for (const code of [
    'const x = <Picker classes={{ stable: { label: "Indexed funds" } }} />;',
    'const x = <Picker classNames={{ a: { b: { title: "The indexer is behind the chain" } } }} />;',
    'const r = { classes: { a: { b: "The indexer is behind the chain" } } };',
    // The sticky `||=` on the remembered reader used to be the only thing holding this
    // one, and counting the hops makes it moot rather than doubly held.
    'const r = { classNames: { title: { base: "The indexer is behind the chain" } } };',
  ]) assert.ok(lint(code).length > 0, `missed: ${code}`);

  // The `^` anchor on the key pattern, which the singular fixtures above leave free: a
  // name merely ENDING in `classes` is no more a class map than one ending in `class`.
  for (const code of [
    'const r = { assetClasses: { name: "Indexed funds" } };',
    'const r = { subclasses: { row: "The indexer is behind the chain" } };',
    'const x = <Picker subclasses={{ row: "The indexer is behind the chain" }} />;',
  ]) assert.ok(lint(code).length > 0, `missed: ${code}`);

  // And what the remembered reader REALLY keeps reported. This had no fixture of its own,
  // and the comment claimed the `classes: [{ title }]` case above instead — which the
  // array rule holds, not this one. A review separated them.
  assert.ok(lint('const r = { classes: { title: "The indexer is behind the chain" } };').length > 0);

});

test('the same word is a class list or copy by its POSITION, not its spelling', () => {
  // THE RULE, not the cases. What broke twice here was never a particular name: it was
  // that the same word means different things in different POSITIONS. A class map's slot
  // and a copy prop are spelt identically, so a narrowing by name went wrong in one
  // direction and its fix went wrong in the other, and every per-case fixture above stayed
  // green through both. A third narrowing will arrive as a word nobody listed.
  //
  // So this holds the name CONSTANT and varies only the position, asserting the answers
  // differ. It cannot pass unless position is what decides. `"indexing"` is chosen because
  // it reports ONLY by position — as a bare literal it is one lowercase word and the
  // sentence test says nothing — so neither half can pass by accident.
  for (const name of ['title', 'label', 'heading', 'content', 'summary', 'caption',
    'legend', 'footer']) {
    const slot = `const x = <Panel classes={{ ${name}: "flex cursor-pointer" }} />;`;
    const key = `const d = { tier: { ${name}: "indexing" } };`;
    const prop = `const x = <Alert ${name}="indexing" />;`;
    assert.deepEqual(said(slot), [],
      `a class map's ${name} slot is a class list, whatever a copy prop calls it: ${slot}`);
    assert.ok(lint(key).length > 0,
      `a ${name} key with nothing above it is read by someone: ${key}`);
    assert.ok(lint(prop).length > 0,
      `a ${name} attribute is read by someone: ${prop}`);
  }
  // And the control for that choice of string, without which both halves above could pass
  // on a rule that ignores position entirely.
  assert.deepEqual(said('const s = "indexing";'), [],
    'a bare "indexing" must be silent, or the position pins above prove nothing');

});

test('every container the walk crosses carries class names through it', () => {
  // Nine of the thirteen container types were unpinned, because the two fixtures that
  // covered them held ONE-TOKEN strings: `"cursor-wait"` has no whitespace, so the
  // sentence test could never report it and the fixture passed with the whole exemption
  // switched off. Each line below holds a two-token class list, so removing its container
  // stops the walk and the string is reported by name.
  for (const [container, code] of [
    ['ConditionalExpression',
      'const x = <div className={busy ? "flex cursor-wait" : "gap-2 cursor-pointer"} />;'],
    ['LogicalExpression', 'const x = <div className={open && "flex cursor-pointer"} />;'],
    ['TemplateLiteral',
      'const x = <div className={`flex ${open ? "gap-2 cursor-pointer" : ""}`} />;'],
    ['BinaryExpression', 'const x = <div className={"flex cursor-pointer" + extra} />;'],
    ['TSAsExpression', 'const x = <div className={"flex cursor-pointer" as string} />;'],
    ['TSSatisfiesExpression',
      'const x = <div className={"flex cursor-pointer" satisfies string} />;'],
    ['TSNonNullExpression',
      'const x = <div className={(busy ? "flex cursor-wait" : undefined)!} />;'],
    ['AssignmentPattern', 'function Row({ className = "flex cursor-pointer" }) {}'],
    ['SpreadElement', 'const x = <div className={cx(...["flex cursor-pointer"])} />;'],
  ]) assert.deepEqual(said(code), [],
    `${container} stopped carrying class names: ${code}`);

  // The two endings that only appear in this tree a handful of times, so that narrowing
  // the pattern to `className` alone is a red test rather than a free change.
  for (const code of [
    'const x = <List classes={{ row: "flex cursor-pointer" }} />;',
    'const x = <Menu classNames={{ item: "flex cursor-pointer" }} />;',
    'const x = <Item itemClass="flex cursor-grab" />;',
  ]) assert.deepEqual(said(code), [], `false positive: ${code}`);
});

// Each content pattern matches a FRAGMENT, so asking them of a whole string let one URL,
// one `(` or one leading `#` switch off a sentence around it.
test('one URL or one bracket does not switch off the sentence around it', () => {
  for (const code of [
    'const m = "The indexer is behind, see https://status.example.com";',
    'const m = "The indexer(s) are behind the chain";',
    'const m = "Visit app.blast.fun while the indexer catches up";',
    'const m = "#1 indexed coin today";',
    'const m = "\u2026 still indexing your trades";',
    'const m = "note: the indexer is behind the chain";',
  ]) assert.ok(lint(code, 'apps/web/src/lib/copy.ts').length > 0, `missed: ${code}`);

  // A path, a URL or a key stays quiet, and it is worth being exact about WHY, because
  // the patterns that used to claim this job were deleted for not doing it: a string with
  // no whitespace has at most one word, so the word count alone keeps it quiet.
  for (const code of [
    'const p = "./lib/cursor.ts";',
    'const k = "indexer.lag.count";',
    'const u = "https://docs.example.com/checkpoint";',
    'const q = "/api/trades?cursor=abc";',
    'const f = "checkpoint.json";',
    'const s = "@blast/indexer/client";',
  ]) assert.deepEqual(said(code, 'apps/web/src/lib/codes.ts'), [], `false positive: ${code}`);
  for (const text of ['./lib/cursor.ts', 'indexer.lag.count', '@blast/indexer/client']) {
    assert.ok(letterWords(text) < 2, `${text} would need a pattern to stay quiet`);
  }

  // The two patterns that are left must each be reachable: a multi-word string that the
  // word count WOULD call copy, and does not because of what it is.
  for (const code of [
    'const c = { style: "1px solid var(--cursor)" };',
    'const c = { style: "calc(100% - var(--cursor-width))" };',
    'const c = { style: "cursor: pointer" };',
  ]) assert.deepEqual(said(code, 'apps/web/src/lib/codes.ts'), [], `false positive: ${code}`);
  assert.ok(letterWords('1px solid var(--cursor)') >= 2, 'that case no longer needs a pattern');

  // Each pattern needs a case that ONLY it can keep quiet, or deleting it breaks nothing
  // and it is decoration. The first version tested one string holding both.
  for (const code of [
    'const c = { style: "calc(100% - cursor)" };',
    'const c = { style: "1px solid var(--cursor)" };',
  ]) assert.deepEqual(said(code, 'apps/web/src/lib/codes.ts'), [], `false positive: ${code}`);

  // A real CSS declaration stays quiet, and the gate is which plumbing word is in it,
  // not how short it is. `cursor` is the only word of ours that is also CSS.
  for (const code of [
    'const c = { style: "cursor: pointer" };',
    'const c = { style: "transition: cursor 0s" };',
  ]) assert.deepEqual(said(code, 'apps/web/src/lib/codes.ts'), [], `false positive: ${code}`);

  // And a declaration-shaped string holding any OTHER word of ours is reported, which is
  // the whole point of replacing the word count: `note: indexing delayed` is three words,
  // so the old gate excused it.
  for (const code of [
    'const m = "note: indexing delayed";',
    'const m = "fee: checkpoint soon";',
    // A named grid line is the accepted cost. `grid-column: checkpoint` is valid CSS if a
    // line is called `checkpoint`, and this reports it. That direction is the one to be
    // wrong in: a grid line named after our plumbing is itself worth renaming, and the
    // fix is free. The alternative was a list of CSS property names to keep current.
    'const css = "grid-column: checkpoint";',
  ]) assert.ok(lint(code, 'apps/web/src/lib/copy.ts').length > 0, `missed: ${code}`);

  // Neither operand carries the word; the value does.
  for (const code of [
    'const x = <Badge label={"check" + "point"} />;',
    'const m = "check" + "po" + "int is behind now";',
  ]) assert.ok(lint(code).length > 0, `missed: ${code}`);
  for (const code of [
    'const m = "check" + n + "point";',
    'const m = "hello " + "world";',
  ]) assert.deepEqual(said(code, 'apps/web/src/lib/codes.ts'), [], `false positive: ${code}`);
  // One report for the chain, not one per operand that mentions it.
  assert.equal(lint('const m = "the indexer" + " is behind";', 'apps/web/src/lib/copy.ts').length, 1);
});

// Between tags is a copy position for the same reason JSXText is: it renders. Leaving it
// out left the commonest status label one node away from passing.
test('an expression between tags is copy, and so is a copy prop default', () => {
  for (const code of [
    'const x = <p>{busy ? "indexing\u2026" : "live"}</p>;',
    'const x = <p>{`${pct}% indexed`}</p>;',
    'const x = <p>{n} {"indexed"}</p>;',
    'const x = <p>{n + " indexed"}</p>;',
    'const x = <>{busy ? "Indexing\u2026" : "Live"}</>;',
    'function Badge({ label = "Indexing\u2026" }) { return <b>{label}</b>; }',
    'function Badge({ detail = "the cursor is behind" }) { return <b>{detail}</b>; }',
  ]) assert.ok(lint(code).length > 0, `missed: ${code}`);

  // A label keeps its trailing punctuation; the ellipsis is why this used to be missed.
  for (const code of [
    'const m = "Indexing\u2026";',
    'const m = "Replaying.";',
  ]) assert.ok(lint(code, 'apps/web/src/lib/copy.ts').length > 0, `missed: ${code}`);

  // Every member of the climb must carry its weight, or it is decoration. Each case below
  // uses a LOWER-CASE single word, so the word count cannot catch it and only the climb
  // can: with its node type removed from PASSES_THROUGH, that line stops reporting. The
  // first version of this test used capitalised copy, which every case reported anyway.
  for (const code of [
    'const x = <Badge label={("indexing") satisfies string} />;',
    'const x = <Badge label={(busy ? "indexing" : null)!} />;',
    'const x = <Badge label={a ? (b ? "indexing" : "x") : "y"} />;',
    'const x = <Badge label={`${busy ? "indexing" : "live"}`} />;',
    'const x = <Badge label={value! || "indexing"} />;',
    'function Badge({ label = "indexing" }) { return <b>{label}</b>; }',
    'const x = <>{busy ? "indexing" : "live"}</>;',
  ]) assert.ok(lint(code).length > 0, `missed: ${code}`);
});

test('code is not copy, and the parser is why that needs no rules', () => {
  // The whole class of false positive the text versions had. A ternary between two angle
  // brackets, a type annotation, a member path: none of it is a string, so none of it is
  // reachable here. The last of these was reported as copy by the fourth text version.
  for (const code of [
    'const v = state.view.snapshot.checkpoint ? view : state.newer;',
    'function read(value: T, checkpoint: number | undefined): T { return value; }',
    'type T = Promise<X> extends Checkpoint ? Promise<Y> : never;',
    'type Props = { checkpoint: number; cues: ReadonlyMap<string, string> };',
    'if (frame.checkpoint > seen) { apply(frame); }',
    'const z = y > 1 ? cursor : checkpoint < 2;',
    'const n = items.findIndex((item) => item.id === cursor);',
    'import { cursor } from "@blast/core/modules/launchpad-contract/cursor.ts";',
  ]) assert.deepEqual(said(code, 'apps/web/src/lib/model.ts'), [], `false positive: ${code}`);

  // A string that is a path, a URL, a query key or a CSS declaration is still not copy.
  for (const code of [
    'const url = "https://blast-infra.invalid/v1/checkpoints";',
    'const path = "trades?cursor=abc&limit=20";',
    'const key = `m:${frame.cursor}`;',
  ]) assert.deepEqual(said(code, 'apps/web/src/lib/model.ts'), [], `false positive: ${code}`);

  // A comment is not copy either, and the parser never offers one.
  assert.deepEqual(said('const x = <p>{/* the indexer is behind */}</p>;'), []);
});

test('the vocabulary and the sentence test, which are the only judgements left', () => {
  assert.ok(WORD.test('the indexer is behind'));
  assert.ok(WORD.test('blast-infra'));
  assert.ok(!WORD.test('indexing fees are live'.replace('indexing', 'trading')));
  // Words are whitespace-separated tokens: an identifier has no spaces in it.
  assert.ok(readsAsCopy('INDEXER LAG'));
  assert.ok(readsAsCopy('Checkpoint'));
  assert.ok(!readsAsCopy('indexer-lag'));
  assert.ok(!readsAsCopy('grid-column: span 2'));
  assert.ok(readsAsCopy('note: indexing is behind the chain'));
});
