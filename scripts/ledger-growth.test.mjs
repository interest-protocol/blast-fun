import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { git } from './eslint/git-env.mjs';
import {
  baseRef, fileOf, ledgerAt, ledgerGrowth, ledgerOnDisk, isOfKind, lists, newKinds, renames, resolves,
} from './eslint/ledger-growth.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const DETECTOR = 'apps/web/scripts/layout-faults.browser.ts';

// Every ledger, and the sentence each one's growth should provoke.
// Each already states in its
// own words that it only shrinks — "remove a file from the list when it is converted,
// never add one" — and a rule nothing runs does not hold, which is this whole change.
const LEDGERS = [
  // `reword` is on only here: these entries ARE the copy, so changing a ledgered sentence
  // has to be possible. Everywhere else an entry names a subject, and a changed subject is
  // a different violation.
  { path: 'scripts/eslint/ui-language-legacy.json', reword: true,
    fix: 'say what the trader gets instead; do not ledger new copy' },
  { path: 'scripts/eslint/asset-identity-legacy.json',
    fix: 'fix the shared path so it reaches every asset; do not ledger a new special case' },
  { path: 'scripts/eslint/docs-unreachable-ledger.json',
    fix: 'link the document or delete it; do not ledger a new orphan' },
  { path: 'scripts/eslint/fixed-sleeps-allowed.json',
    fix: 'wait for the condition with waitFor; do not ledger a new fixed sleep' },
  { path: 'scripts/eslint/shared-controls-legacy.json',
    fix: 'use the shared control from blast-ui; do not ledger a new hand-rolled one' },
  { path: 'scripts/eslint/shared-patterns-legacy.json',
    fix: 'use the shared pattern from blast-ui; do not ledger a new hand-rolled one' },
  { path: 'scripts/eslint/own-figures-legacy.json',
    fix: 'use a shared figure writer; do not ledger a new hand-written one' },
  { path: 'scripts/eslint/watched-ref-legacy.json',
    fix: 'keep the element in state and return its setter as the ref; do not ledger a new hook' },
  { path: 'apps/web/scripts/layout-faults-legacy.json', detector: DETECTOR,
    fix: 'mend the screen; do not ledger a new fault' },
  { path: 'apps/web/src/components/blast-ui/spacing-legacy.json',
    fix: 'use a step of the spacing scale; do not ledger a new value' },
  { path: 'apps/web/e2e/pages/faults-legacy.json', detector: DETECTOR,
    fix: 'mend the page; do not ledger a new fault' },
  { path: 'apps/web/e2e/not-in-ci.json',
    fix: 'bring the browser test up to date; do not take one out of CI' },
];

// What the V2 release brings from `dev`, name by name (Jose, 2026-12-24): three contracts, no coin, and the drawings that
// `dev`'s icon rule lists because they are not icons. Once `main` holds them they are no growth: remove this with the first
// change after `dev` restarts from `main`, and never add to it.
const V2_RELEASE = new Set([
  'identityDeclarations: apps/web/src/components/agent/owner-action.ts RETARDIO_VAULT_PACKAGE',
  'identityDeclarations: apps/web/src/components/launchpad/trade/orders/aftermath-orders.ts DCA_ORDER_PACKAGE',
  'identityDeclarations: apps/web/src/components/launchpad/trade/orders/aftermath-orders.ts LIMIT_ORDER_PACKAGE',
  'apps/web/src/app/(app)/(social)/crew/_profile/ProfileScreen.tsx: icon -> 1',
  'apps/web/src/components/blast-ui/CoinPostQuantumMark.tsx: icon -> 1',
  'apps/web/src/components/blast-ui/blocks/coin/wallet-concepts.tsx: icon -> 1',
  'apps/web/src/components/blast-ui/blocks/home/StageIcon.tsx: icon -> 1',
  'apps/web/src/components/blast-ui/blocks/home/TickerHintLine.tsx: icon -> 1',
  'apps/web/src/components/blast-ui/blocks/home/TickerHintLine.tsx: icon -> 2',
  'apps/web/src/components/blast-ui/kit/IconButton.example.tsx: icon -> 1',
  'apps/web/src/components/blast-ui/kit/Spinner.tsx: icon -> 1',
  'apps/web/src/components/blast-ui/kit/Tag.tsx: icon -> 1',
  'apps/web/src/components/blast-ui/kit/Tag.tsx: icon -> 2',
  'apps/web/src/components/blast-ui/kit/Tag.tsx: icon -> 3',
  'apps/web/src/components/blast-ui/kit/icons-coin.tsx: icon -> 1',
]);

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

  // A count per file: raising it allows one more, so the count is part of the entry.
  assert.deepEqual(ledgerGrowth({ 'a.tsx': 2 }, { 'a.tsx': 2 }), []);
  assert.deepEqual(ledgerGrowth({ 'a.tsx': 2 }, { 'a.tsx': 1 }), [], 'a lower count is a removal');
  assert.deepEqual(ledgerGrowth({ 'a.tsx': 2 }, { 'a.tsx': 3 }), ['a.tsx: -> 3']);
  assert.deepEqual(ledgerGrowth({ 'a.tsx': 2 }, { 'a.tsx': 2, 'b.tsx': 1 }), ['b.tsx: -> 1']);
  // Reading only arrays and objects dropped a `{ file: count }` ledger's keys entirely,
  // so its growth was always empty and the check read green over anything.
  assert.deepEqual(lists({ 'a.tsx': 2 }), { 'a.tsx': ['-> 1', '-> 2'] });
  assert.deepEqual(lists({ 'a.tsx': { tablist: 2 } }),
    { 'a.tsx': ['tablist -> 1', 'tablist -> 2'] });

  // The non-list fields a ledger carries for its reader are not entries. A string says
  // nothing about size, so it is not an allowance; a number is one.
  assert.deepEqual(lists({ allowed: ['a'], why: 'text' }), { allowed: ['a'] });
});

test('a moved file keeps its allowance, and a reworded entry is not a new one', () => {
  // A rename. Every ledgered path is in the entry text, so without the map a `git mv`
  // failed a required check and the only way through was deleting an entry.
  const moved = (entry) => entry.replace('old/a.ts', 'new/a.ts');
  assert.deepEqual(ledgerGrowth(['old/a.ts:Checkpoint'], ['new/a.ts:Checkpoint'], moved), []);
  assert.deepEqual(ledgerGrowth(['old/a.ts:Checkpoint'], ['new/a.ts:Checkpoint']),
    ['allowed: new/a.ts:Checkpoint'], 'without the map the same move reads as growth');

  // Two pages named page.tsx. A path cut short at the first bracket made these one bucket,
  // and the privacy and terms pages are exactly that shape.
  assert.deepEqual(
    ledgerGrowth(['app/privacy/page.tsx:the indexer is behind'],
      ['app/terms/page.tsx:the indexer is behind']),
    ['allowed: app/terms/page.tsx:the indexer is behind']);
  // A route key with brackets and parentheses in it still moves as one path.
  const movedRoute = (entry) => entry.replace('old/(g)/[id]/page.tsx', 'new/(g)/[id]/page.tsx');
  assert.deepEqual(
    ledgerGrowth({ 'old/(g)/[id]/page.tsx': 2 }, { 'new/(g)/[id]/page.tsx': 2 }, movedRoute), []);

  // A `{ file: count }` ledger keeps the path as its key, so the list name moves too.
  const movedKey = (entry) => entry.replace('old/a.tsx', 'new/a.tsx');
  assert.deepEqual(ledgerGrowth({ 'old/a.tsx': 2 }, { 'new/a.tsx': 2 }, movedKey), []);
  assert.deepEqual(ledgerGrowth({ 'old/a.tsx': 2 }, { 'new/a.tsx': 3 }, movedKey),
    ['new/a.tsx: -> 3'], 'a move does not also raise the count');

  // A reword in place: the privacy page's paragraphs are the entry text itself.
  const on = { reword: true };
  assert.deepEqual(
    ledgerGrowth(['a.ts:indexers may be public'], ['a.ts:indexers can be public'], undefined, on),
    []);
  // Off by default, and off is what every ledger but ui-language gets.
  assert.deepEqual(ledgerGrowth(['a.ts:indexers may be public'], ['a.ts:indexers can be public']),
    ['allowed: a.ts:indexers can be public'], 'the leniency is opt-in');
  // The shape that made it opt-in: an identity-ledger entry is also two words after a path,
  // so inferring the leniency let one removed entry buy one new special case in that file.
  assert.deepEqual(
    ledgerGrowth({ comparisons: ['core-coins.ts identity list CORE_COINS'] },
      { comparisons: ['core-coins.ts identity list JOEY_BOOSTED'] }),
    ['comparisons: core-coins.ts identity list JOEY_BOOSTED'],
    'swapping which list a file may hard-code is growth');
  assert.deepEqual(ledgerGrowth({ comparisons: ['x.ts symbol WIF'] },
    { comparisons: ['x.ts symbol JOEY'] }),
  ['comparisons: x.ts symbol JOEY'], 'so is swapping which symbol it branches on');
  // Two sentences in for one out is growth, and the extra one is named.
  assert.deepEqual(ledgerGrowth(['a.ts:the indexer is behind'],
    ['a.ts:the indexer is catching up', 'a.ts:trades are replayed later'], undefined, on),
  ['allowed: a.ts:trades are replayed later']);
  // A different file gets no leniency from this one's removal.
  assert.deepEqual(
    ledgerGrowth(['a.ts:the indexer is behind'], ['b.ts:the indexer is behind'], undefined, on),
    ['allowed: b.ts:the indexer is behind']);
  // The leniency reaches prose only. A pinned name is one token, and swapping which id a
  // file may hard-code is exactly what that ledger exists to catch.
  assert.deepEqual(ledgerGrowth({ pins: ['a.ts JOEY'] }, { pins: ['a.ts KARES'] }, undefined, on),
    ['pins: a.ts KARES'], 'a swapped name is growth even where reword is on');
  assert.deepEqual(ledgerGrowth(['f.ts:10 NAME'], ['f.ts:42 OTHER'], undefined, on),
    ['allowed: f.ts:42 OTHER'], 'nor is a reason code prose');
  // Nor does a bare name, which has no file to be reworded in.
  assert.deepEqual(ledgerGrowth(['SUI'], ['JOEY']), ['allowed: JOEY'], 'a swap is still growth');
});

test('the base is the branch we merge into, not this branch\u2019s own last commit', (t) => {
  // `HEAD^1` is the base only on a merge commit GitHub built. After a local
  // `git merge origin/main` the parents are the other way round, and taking `HEAD^1` from
  // the parent count alone compared each ledger against this branch's previous commit:
  // every comparison passed and said nothing. Outside CI, origin/main wins.
  //
  // The scoping is deliberate, and so is saying so OUT LOUD: an early `return` here reports
  // a pass, so on every CI run this test was green having asserted nothing, and nothing in
  // the output said which. `baseRef` is still called before the skip, so a throw still
  // fails the test wherever it runs.
  const base = baseRef(ROOT);
  if (process.env.LEDGER_BASE || inCI()) {
    return t.skip('local-only: in CI HEAD^1 legitimately IS the base, and LEDGER_BASE overrides both');
  }
  assert.notEqual(base, 'HEAD^1', 'a local run must not compare against its own last commit');
});

test('a base to compare against is always found in CI', (t) => {
  // The failure mode this guards is the one that makes a growth check worthless: no base
  // ref, so every comparison below skips, and the run reads as green. contributor.yml
  // checks out with fetch-depth 2, so a run on a merge commit has its base as the first
  // parent; otherwise origin/main stands in.
  //
  // It deliberately does NOT require the base to carry the ledgers. On the pull request
  // that introduces them there is nothing to compare against, and failing there would
  // mean a ledger could never be added at all. That window closes the moment this merges.
  const base = baseRef(ROOT);
  // The mirror of the skip above, and the worse half of the pair: a test named for what CI
  // guarantees reported a PASS on every local run, having asserted nothing at all.
  if (!inCI()) return t.skip('CI-only: outside CI there is no fetch-depth to rely on');
  assert.ok(base, 'no base ref: every comparison below would have skipped, which is not a pass');
  // Nonempty is not the same as readable. A base that does not resolve makes every
  // `git show <base>:<ledger>` fail, which reads as "the base has no such ledger", so all
  // six comparisons skip and the guard passes having compared nothing.
  assert.ok(resolves(ROOT, base),
    `the base ref ${base} does not resolve to a commit, so every comparison below would`
    + ' skip. A base that cannot be read is not a base.');
});

test('a base that cannot be read is refused rather than quietly skipped', () => {
  // The one door left open: `LEDGER_BASE` was returned without being checked, so
  // `LEDGER_BASE=typo` made all six comparisons skip and the growth guard pass having
  // compared nothing. This is the shape of every other hole found in this file — the check
  // that cannot fail — so it is pinned here rather than trusted to the CI guard above,
  // which does not run outside CI.
  const saved = process.env.LEDGER_BASE;
  process.env.LEDGER_BASE = 'ledger-base-that-is-not-a-ref';
  try {
    assert.throws(() => baseRef(ROOT), /does not resolve to a commit/);
    assert.equal(resolves(ROOT, 'ledger-base-that-is-not-a-ref'), false);
    assert.equal(resolves(ROOT, 'HEAD'), true, 'and a real ref still resolves');
  } finally {
    if (saved === undefined) delete process.env.LEDGER_BASE;
    else process.env.LEDGER_BASE = saved;
  }
  // The contract the skip below rests on, asserted where it can actually fail: whatever
  // `baseRef` returns in this checkout, it resolves. A future branch of it that returns an
  // unreadable ref would skip every comparison and read as green.
  const base = baseRef(ROOT);
  if (base) {
    assert.ok(resolves(ROOT, base),
      `baseRef returned ${base}, which does not resolve: every comparison would skip`);
  }
});

test('fileOf finds the path in every ledger entry that has one', () => {
  // `fileOf` is what carries an allowance across a `git mv`. A path shape it cannot see
  // means a rename of that file reads as a deleted entry and a new one, so a required
  // check fails with no way through but deleting an entry the move did not fix. The
  // extension list left out `.json` and plain `.js`, and the identity ledger records four
  // of those. Derived from the ledgers, so a new shape in one of them fails here.
  // A detector's ledger names screens and the words on them.
  const entries = LEDGERS.filter(({ detector }) => !detector).flatMap(({ path }) => {
    const ledger = ledgerOnDisk(ROOT, path);
    return ledger ? Object.values(lists(ledger)).flat() : [];
  });
  const withPath = entries.filter((entry) => entry.includes('/') && /\.\w+\b/.test(entry));
  assert.ok(withPath.length > 100, `only ${withPath.length} entries name a file; the ledgers are not being read`);
  assert.deepEqual(withPath.filter((entry) => fileOf(entry) === null), [],
    'these entries name a file that the rename map cannot find, so moving it fails the check');
  for (const shape of ['apps/web/analytics/public/dashboard.js',
    'packages/core/src/x/create-draft.schema.json', 'apps/web/src/app/page.tsx',
    'scripts/eslint/ledger-growth.mjs']) {
    assert.equal(fileOf(`${shape} identity list X`), shape, `fileOf cannot see ${shape}`);
  }
});

for (const { path, fix, detector, reword = false } of LEDGERS) {
  test(`${path} does not grow against the branch it merges into`, (t) => {
    const base = baseRef(ROOT);
    if (!base) return t.skip('no base ref; the CI guard above is what keeps this honest');
    const before = ledgerAt(ROOT, base, path);
    // `ledgerAt` returns null both for "the base does not carry this ledger yet", which
    // is the honest skip on the pull request that introduces one, and for "the base could
    // not be read at all", which used to skip all six and read as green. The second case
    // is gone at the source: every ref `baseRef` can return has been resolved before it
    // returns, and the test above pins that, so a null here means the first case. An
    // assertion here as well could not fail, and this PR is about not writing those.
    if (before === null) return t.skip(`${base} has no ${path} yet`);
    const now = ledgerOnDisk(ROOT, path);
    // A ledger the base carries and this tree does not is not a pass. Comparing `before`
    // with itself in that case let a rename, a delete or a broken file through silently.
    assert.ok(now, `${base} has ${path} and this tree does not. A ledger cannot be renamed,
`
      + 'deleted or left unparseable to escape this check: delete its entries instead.');
    const firstDay = detector ? newKinds(ROOT, base, detector) : [];
    const grew = ledgerGrowth(before, now, renames(ROOT, base), { reword })
      .filter((entry) => !V2_RELEASE.has(entry) && !isOfKind(entry, firstDay));
    assert.deepEqual(grew, [],
      `this branch adds an allowance to ${path}. An entry may record an old violation; it\n`
      + `may not silence a new one — ${fix}:\n  ${grew.join('\n  ')}`);
  });
}

/** A throwaway repository, so these can be asked about a tree this one is not. */
function scratchRepo(build) {
  const dir = mkdtempSync(join(tmpdir(), 'blast-ledger-'));
  const run = (...args) => git(args, { cwd: dir, stdio: ['ignore', 'ignore', 'ignore'] });
  try {
    run('init', '--quiet');
    run('config', 'user.email', 'test@example.invalid');
    run('config', 'user.name', 'Ledger Test');
    // Repository-local, so the developer's own Git settings cannot decide the result. A
    // review ran these under three everyday globals and each one turned a test red:
    // `commit.gpgsign` (no key in a throwaway repo), `merge.ff=only` (the merge below is
    // the point of the test) and `core.quotePath=false` (a quoting demonstration needs the
    // quoting). A test that passes on my machine and not on yours pins nothing.
    run('config', 'commit.gpgsign', 'false');
    run('config', 'merge.ff', 'false');
    run('config', 'core.quotePath', 'true');
    // And a global `core.hooksPath` holding a policy `commit-msg` hook rejected every
    // commit below. A directory that does not exist is how Git is told there are none.
    run('config', 'core.hooksPath', join(dir, 'no-hooks'));
    return build(dir, run);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Whether this run is in CI, asked the SAME way by both halves of the pair below.
 *
 * They used to disagree: one keyed on `GITHUB_EVENT_NAME` and the other on `CI`. Real CI
 * sets both, so it was fine there — but with only `GITHUB_EVENT_NAME` set, which is how a
 * CI run gets simulated, BOTH skipped and the base guard asserted nothing. A pair that is
 * meant to cover each other's gap has to agree on where the gap is.
 *
 * One setting still skips both halves: `LEDGER_BASE` set outside CI, which is how a base
 * is named by hand. That is covered elsewhere rather than here — `baseRef` THROWS on an
 * override that does not resolve, and "a base that cannot be read is refused rather than
 * quietly skipped" asserts that in every setting.
 */
const inCI = () => Boolean(process.env.CI || process.env.GITHUB_EVENT_NAME);

/** Runs `body` with these environment variables unset, then puts them back. */
function without(names, body) {
  const saved = names.map((name) => [name, process.env[name]]);
  for (const [name] of saved) delete process.env[name];
  try {
    return body();
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

// `renames` had no pin at all: its only caller asked the live tree, which has no renames
// against its base, so every one of four mutations — dropping `-z`, walking two fields
// always, mapping the rename backwards, and not recording it — left the suite green. A
// rename is what the rewriter is FOR, so it needs a tree that has one.
//
// Two renames, not one, and a modification between them. With one rename a walk that
// always steps by two still lands on it by luck; with two it loses the second. And the
// first rename lands on a path Git QUOTES unless asked for `-z`, which is the hole the
// review found. The destinations have distinct contents on purpose: given two identical
// files Git picks the rename itself, and an earlier version of this fixture pinned Git's
// choice rather than our parsing.
test('a ledger entry follows the file when this branch renames it', () => {
  scratchRepo((dir, run) => {
    writeFileSync(join(dir, 'one.ts'), 'export const one = 1;\n');
    writeFileSync(join(dir, 'two.ts'), 'export const two = 2;\n');
    writeFileSync(join(dir, 'kept.ts'), 'export const kept = 3;\n');
    run('add', '--all');
    run('commit', '--quiet', '-m', 'first');

    run('mv', 'one.ts', 'caf\u00e9.ts');
    run('mv', 'two.ts', 'moved.ts');
    writeFileSync(join(dir, 'kept.ts'), 'export const kept = 33;\n');
    run('add', '--all');
    run('commit', '--quiet', '-m', 'two renames and a modification');

    const rewrite = renames(dir, 'HEAD~1');
    const says = (file) => rewrite(`${file}:a sentence a trader reads`);
    assert.equal(says('one.ts'), 'caf\u00e9.ts:a sentence a trader reads',
      'the entry did not follow a rename into a path Git quotes');
    assert.equal(says('two.ts'), 'moved.ts:a sentence a trader reads',
      'the second rename was lost: the field walk stepped over it');
    assert.equal(says('kept.ts'), 'kept.ts:a sentence a trader reads',
      'a modified file is not a rename');
    // Direction: mapping it backwards rewrites nothing on this branch and reads as "no
    // rename", which is the answer that lets an allowance in as a brand new one.
    assert.equal(says('moved.ts'), 'moved.ts:a sentence a trader reads',
      'the map is the wrong way round: it rewrote the destination');

    // And what `-M` is actually for. Git finds renames by default, so dropping the flag
    // changed nothing and the first version of this test called it green. `diff.renames`
    // is a repository setting, and with it off a rename reads as a delete and an add —
    // every entry on a moved file then reads as a brand new allowance. `-M` overrules it.
    run('config', 'diff.renames', 'false');
    assert.equal(renames(dir, 'HEAD~1')(`one.ts:a sentence a trader reads`),
      'caf\u00e9.ts:a sentence a trader reads',
      'diff.renames=false switched rename detection off: -M is meant to overrule it');
  });
});

// A base that is this branch's own previous commit makes the comparison compare a ledger
// with itself, which is a check that cannot fail. `HEAD^1` is the base only on a merge ref
// GitHub built: a merge of main INTO this branch reverses the parents, so the old local
// fallback picked exactly the wrong parent on exactly the branch most likely to have one.
test('with no base to compare against, there is no base rather than this branch', () => {
  // Both of them: `LEDGER_BASE` is read FIRST, and is the documented way to name a base by
  // hand, so a developer who has one set watched this test fail for the one reason it is
  // not about. A test that reads the ambient environment is testing the machine.
  const found = without(['GITHUB_EVENT_NAME', 'LEDGER_BASE'], () => {
    return scratchRepo((dir, run) => {
      writeFileSync(join(dir, 'a.txt'), 'one\n');
      run('add', '--all');
      run('commit', '--quiet', '-m', 'first');
      run('checkout', '--quiet', '-b', 'side');
      writeFileSync(join(dir, 'b.txt'), 'two\n');
      run('add', '--all');
      run('commit', '--quiet', '-m', 'side');
      run('checkout', '--quiet', '-');
      writeFileSync(join(dir, 'c.txt'), 'three\n');
      run('add', '--all');
      run('commit', '--quiet', '-m', 'ours');
      // The shape that matters: side merged INTO our branch, so HEAD^1 is OUR commit.
      run('merge', '--no-edit', '--quiet', '--no-ff', 'side');
      return baseRef(dir);
    });
  });
  assert.equal(found, null,
    'a merge of another branch into this one is not a base: HEAD^1 is our own commit');
});

test('a kind of fault is new only on the branch that teaches it', () => {
  scratchRepo((dir, run) => {
    const write = (...kinds) => writeFileSync(join(dir, 'detector.ts'), kinds.map((kind) => `x = \`${kind}: \${nameOf(node)}\`;\n`).join(''));
    write('words are cut');
    run('add', '--all');
    run('commit', '--quiet', '-m', 'first');
    write('words are cut', 'a list slides');
    assert.deepEqual(newKinds(dir, 'HEAD', 'detector.ts'), ['a list slides']);
    run('commit', '--quiet', '--all', '-m', 'second');
    assert.deepEqual(newKinds(dir, 'HEAD', 'detector.ts'), []);
    write('words are cut short', 'a list slides');
    assert.throws(() => newKinds(dir, 'HEAD', 'detector.ts'), /no longer says "words are cut"/);
  });
  assert.ok(isOfKind('phone /coin: 390px, a list slides: div "Top 10"', ['a list slides']));
  assert.ok(!isOfKind('coin-row: words are cut: span "a list slides: now"', ['a list slides']));
});

// "The base does not carry this ledger yet" is a reason to skip. "We could not read it" is
// not, and both used to answer null, so a readable ledger could grow with nothing watching.
test('an unreadable ledger on the base is a failure, not a skip', () => {
  scratchRepo((dir, run) => {
    writeFileSync(join(dir, 'good.json'), '["a"]\n');
    writeFileSync(join(dir, 'bad.json'), '["a",\n');
    run('add', '--all');
    run('commit', '--quiet', '-m', 'ledgers');

    assert.deepEqual(ledgerAt(dir, 'HEAD', 'good.json'), ['a']);
    assert.equal(ledgerAt(dir, 'HEAD', 'absent.json'), null,
      'a ledger the base does not carry is the honest skip');
    assert.throws(() => ledgerAt(dir, 'HEAD', 'bad.json'), /do not parse as JSON/);
  });
});
