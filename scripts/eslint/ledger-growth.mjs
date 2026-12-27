// A ceiling bounds how big a ledger is. It does not stop a ledger from changing what it
// holds: remove one entry, add another, and the count is identical, so a brand new
// violation is silenced by a list that looks the same size as before. That is the hole a
// ceiling leaves, and this closes it by comparing the ledger against the copy on the
// branch we are merging into. An entry may record an old violation; it may not silence a
// new one.
//
// The shape is taken from `scripts/ssr-style.test.mjs` on fix/ssr-style-props, so the two
// read the same way. The comparison is pure and unit-tested; only the base ref is I/O.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, requireCwd, requireNulSeparated } from './git-env.mjs';

/** A count of n, as n separate allowances, so a comparison of sets reads it correctly. */
const allowances = (name, count) =>
  Array.from({ length: Math.max(0, count) },
    (_, index) => (name ? `${name} -> ${index + 1}` : `-> ${index + 1}`));

/** A ledger as named lists of entries, whatever shape the file on disk has. */
export function lists(ledger) {
  if (Array.isArray(ledger)) return { allowed: ledger };
  const named = {};
  for (const [key, value] of Object.entries(ledger)) {
    if (Array.isArray(value)) named[key] = value;
    // `{ file: count }`, as the shared-controls ledger counts hand-rolled controls per
    // file. A count of n is n allowances, one per occurrence, so raising it adds an entry
    // and lowering it removes one. Any number in a ledger is read this way: a ceiling
    // raised is an allowance gained too. Reading only arrays and objects dropped these
    // keys entirely, so that ledger's growth was always empty whatever it said.
    else if (typeof value === 'number') named[key] = allowances('', value);
    // `{ name: [file, ...] }`, as the identity ledger pins declaring files: a new file
    // under an existing name is a new allowance, so it has to be an entry of its own.
    else if (value && typeof value === 'object') {
      named[key] = Object.entries(value).flatMap(([name, files]) => {
        if (typeof files === 'number') return allowances(name, files);
        return (Array.isArray(files) ? files : [files]).map((file) => `${name} -> ${file}`);
      });
    }
  }
  return named;
}

// A line number is not part of an allowance: the same violation moves when anything above
// it is edited, and comparing with the number would read that as a new entry.
const withoutLine = (entry) => entry.replace(/:\d+ /, ' ');

// The source file an entry belongs to. Entries are written four ways across these ledgers
// — "<file>:<copy>", "<file> <name>", "<name> -> <file>", and a bare name — so this looks
// for the path rather than a position. A bare name has no file, and gets no leniency below.
// "Not a space and not a colon" rather than a word-character class: a route path holds
// brackets and parentheses (`app/(mission-control)/card/[id]/page.tsx`), and a class that
// stopped at them truncated the path to `page.tsx` — which the privacy and terms pages
// would then have shared as one bucket below.
// The extension list is the one the LEDGERS hold, not the one source files usually have:
// `asset-identity-legacy.json` records four `.js` and `.json` paths
// (`analytics/public/dashboard.js`, three `*.schema.json`). Leaving those out did not
// weaken the comparison, it broke the rename path — moving one of those files left
// `renames()` unable to find its old path, so its unchanged allowances read as new and a
// required check failed with no way through but deleting an entry the move did not fix.
export const fileOf = (entry) =>
  entry.match(/[^\s:]*\.(?:tsx?|mjs|cjs|jsx|json|js|css|md)\b/)?.[0] ?? null;

// What an entry says beyond its path, when that is a sentence: two or more words. A pinned
// NAME is one token, and so is a reason code, so neither is ever read as prose. That line
// is what keeps the leniency below to copy: swapping which id a file may hard-code, or
// which control it may hand-roll, is the very thing those ledgers exist to catch.
const prose = (entry) => {
  const file = fileOf(entry);
  const rest = (file ? entry.replace(file, '') : entry).replace(/^[:\s]+/, '');
  const words = rest.split(/\s+/).filter((word) => /[A-Za-z]{2,}/.test(word));
  return words.length > 1 ? rest : null;
};

/**
 * Every allowance a ledger gained, as "<list>: <entry>". Empty means it only shrank or
 * stayed the same, which is the property every "only shrinks" test name claims.
 *
 * `rename` rewrites a path in a base entry to where that file now is, so moving a file
 * carries its allowance with it. Without it a plain `git mv` of any ledgered file — about
 * a hundred and seventy of them — failed a required check with no way through but deleting
 * an entry the move did not fix.
 *
 * `reword` is per-ledger and OFF by default. Where it is on, a SENTENCE whose wording
 * changed while its file did not is matched against a sentence that left the same file in
 * the same list, which is what makes editing a ledgered sentence possible: the privacy
 * page's paragraphs ARE the entry text, so every wording change read as growth.
 *
 * It must be opt-in rather than inferred from shape. Inferring it from "two or more words
 * after the path" reached the identity ledger, where `core-coins.ts identity list
 * CORE_COINS` is also two words after a path — so one removed entry silently bought one
 * new special case in the same file, which is the one thing that ledger exists to stop. A
 * review caught that; a comment claiming the leniency never reached a pinned name did not
 * make it so. Only the ledger whose entries ARE prose turns it on.
 */
export function ledgerGrowth(before, after, rename = (entry) => entry, { reword = false } = {}) {
  // The list NAME is renamed too: a `{ file: count }` ledger keeps the path as its key, so
  // mapping only the entry text left those ledgers reading a move as a whole new list.
  const was = Object.fromEntries(
    Object.entries(lists(before)).map(([name, entries]) => [rename(name), entries]));
  return Object.entries(lists(after)).flatMap(([name, entries]) => {
    const had = (was[name] ?? []).map((entry) => withoutLine(rename(entry)));
    // Paired with the entry as the ledger writes it, so a failure names what to delete.
    const now = entries.map((entry) => [withoutLine(entry), entry]);
    const kept = new Set(now.map(([entry]) => entry));
    const have = new Set(had);
    // How many entries each file gave up in this list.
    const vacated = new Map();
    for (const entry of had.filter((entry) => !kept.has(entry))) {
      const file = fileOf(entry);
      if (reword && file && prose(entry)) vacated.set(file, (vacated.get(file) ?? 0) + 1);
    }
    const gained = now.filter(([entry]) => {
      if (have.has(entry)) return false;
      const file = fileOf(entry);
      const free = reword && file && prose(entry) ? vacated.get(file) ?? 0 : 0;
      if (free === 0) return true;
      vacated.set(file, free - 1);
      return false;
    });
    return gained.map(([, written]) => `${name}: ${written}`);
  });
}

/**
 * Whether a ref resolves to a commit in this checkout.
 *
 * Exported because a SKIP has to tell the two reasons for an unreadable ledger apart: a
 * base that resolves and simply does not carry this ledger yet, which is the honest skip
 * on the pull request that introduces it, and a base that does not resolve at all, which
 * makes every ledger unreadable and every comparison skip.
 */
export function resolves(cwd, ref) {
  // Ahead of the try, like the two below: this one answers false for an unresolvable ref,
  // and a missing `cwd` would get the same answer — "the base is not there" — when the
  // truth is that nothing was asked.
  requireCwd(cwd);
  try {
    git(['rev-parse', '--verify', `${ref}^{commit}`], { cwd, stdio: ['ignore', 'pipe', 'ignore'] });
    return true;
  } catch { return false; }
}

/**
 * The ref holding the ledger this branch must not grow past.
 *
 * `fetch-depth: 2` in contributor.yml checks out two commits, so `HEAD^1` is available and
 * nothing has to be fetched. What `HEAD^1` means depends on the event:
 *
 *   * pull_request — `refs/pull/N/merge` is a merge commit, and its first parent is the
 *     base branch as GitHub merged it. This is the base the workflow hands react-doctor.
 *   * merge_group — the `main merge queue` ruleset merges with SQUASH, so a queue commit
 *     has ONE parent and a parent count test fails on it. Its single parent is still the
 *     state before this pull request: main's tip, or the queue entry ahead of it. Either
 *     is a correct "before", so the event name is what decides here, not the shape of the
 *     commit. An earlier version of this tested only the parent count, which made the
 *     guard below fail every queue run and turned a required check red for every PR.
 *
 * `merge_group.base_sha` is deliberately not used: for a later entry in a group it can sit
 * outside a depth-2 checkout, which is the same trap as `pull_request.base.sha`.
 *
 * Locally the merge base with `origin/main` stands in, and it is tried BEFORE any parent.
 * The merge base, not `origin/main` itself: a branch that has not caught up with main is
 * compared against entries that landed after it started, and every one of them reads as an
 * allowance this branch removed — or, the other way, main's own new entries read as growth
 * here. `HEAD^1` only means
 * the base on a merge commit GitHub built: when you merge main into your own branch
 * yourself, `HEAD^1` is your branch and `HEAD^2` is main, the other way round. An earlier
 * version here took `HEAD^1` from the parent count alone, so after a local `git merge
 * origin/main` it compared each ledger against this branch's own previous commit and
 * reported no growth — three honest skips became three meaningless passes.
 *
 * `LEDGER_BASE` overrides everything.
 */
export function baseRef(cwd) {
  const override = process.env.LEDGER_BASE;
  if (override) {
    // An override that does not resolve is a typo, and the quiet failure it caused is the
    // worst one this file can have: every `git show <base>:<ledger>` fails, `ledgerAt`
    // reads each failure as "the base has no such ledger", all six comparisons skip, and
    // the growth guard passes having compared nothing. `LEDGER_BASE` pointing at a branch
    // the checkout never fetched did exactly that, while the CI guard below asked only
    // whether the string was empty.
    if (!resolves(cwd, override)) {
      throw new Error(`LEDGER_BASE=${override} does not resolve to a commit here. A base`
        + ' that cannot be read is not a base: every ledger comparison would skip, and the'
        + ' growth check would pass having compared nothing.');
    }
    return override;
  }
  const run = (args) => git(args, { cwd, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const merged = () => {
    try { return run(['rev-list', '--parents', '-n', '1', 'HEAD']).split(/\s+/).length > 2; }
    catch { return false; }
  };
  const event = process.env.GITHUB_EVENT_NAME;
  if (event === 'merge_group' && resolves(cwd, 'HEAD^1')) return 'HEAD^1';
  if (event === 'pull_request' && merged()) return 'HEAD^1';
  if (resolves(cwd, 'origin/main')) {
    try { return run(['merge-base', 'origin/main', 'HEAD']); } catch { return 'origin/main'; }
  }
  // No `origin/main` and no event: nothing here knows what this branch was cut from.
  // `HEAD^1` was the old answer whenever HEAD was a merge, and that is wrong in the one
  // case that matters most — a merge of `main` INTO this branch reverses the parents, so
  // `HEAD^1` is this branch's own previous commit and the ledger is compared with itself.
  // A comparison that cannot fail is worse than no comparison, which is why this is null
  // and `LEDGER_BASE` is the way to name a base by hand.
  return null;
}

/**
 * A rewriter that maps a path in a base entry to where this branch has moved that file.
 *
 * `-M` is not what FINDS the moves — Git has detected renames by default for years, and a
 * mutation dropping the flag left every test green, which is how that claim was caught. It
 * is what keeps a repository's own `diff.renames` from switching detection off: set to
 * `false`, a rename reads as a delete and an add, every ledger entry on a moved file reads
 * as a brand new allowance, and `-M` on the command line overrules it. The test sets that
 * config so the flag is pinned by what it is actually for.
 */
export function renames(cwd, base) {
  // `-z` for the same reason the tracked-file scans use it: without it Git quotes a path
  // holding a byte outside ASCII, and a quoted name matches no ledger entry, so the rename
  // goes unseen and the entry reads as a brand new allowance. With `-z` the fields are
  // NUL-separated and a rename carries two of them.
  const args = ['diff', '-M', '-z', '--name-status', base, '--'];
  // Ahead of the try, all three of them: the catch below swallows a missing ref ON
  // PURPOSE, so anything else thrown inside it is swallowed with it. A missing `cwd` was
  // the first to be hoisted out; `git`'s own refusal of a listing without `-z` is the
  // second, and it had to be — asked inside the try, dropping `-z` from these arguments
  // left the guard silent and every test green. A refusal is only as loud as the nearest
  // catch.
  requireCwd(cwd);
  requireNulSeparated(args);
  let status = '';
  try {
    status = git(args, { cwd, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch { return (entry) => entry; }
  const moved = new Map();
  const fields = status.split('\0').filter(Boolean);
  for (let at = 0; at < fields.length;) {
    const change = fields[at];
    const renamed = change.startsWith('R');
    const [from, to] = [fields[at + 1], fields[at + 2]];
    if (renamed && from && to) moved.set(from, to);
    at += renamed ? 3 : 2;
  }
  if (moved.size === 0) return (entry) => entry;
  return (entry) => {
    const file = fileOf(entry);
    const to = file ? moved.get(file) : undefined;
    return to ? entry.replace(file, to) : entry;
  };
}

/**
 * The ledger as it stands on `base`, or null when that ref does not carry one.
 *
 * Three answers used to look identical, and only one of them is a reason to skip: the base
 * does not carry this ledger yet, which is the honest skip on the pull request that
 * introduces it; the read failed; and the file did not parse. The last two mean "this was
 * not checked", and answering null for them let a readable current ledger grow unwatched.
 * So existence is asked first, and after that a failure throws.
 */
export function ledgerAt(cwd, base, path) {
  // Ahead of the try: a missing ref is swallowed on purpose, and a missing `cwd` would be
  // swallowed with it, leaving a silent fallback instead of an answer.
  requireCwd(cwd);
  const quiet = { cwd, stdio: ['ignore', 'pipe', 'ignore'] };
  try {
    git(['cat-file', '-e', `${base}:${path}`], { ...quiet, stdio: ['ignore', 'ignore', 'ignore'] });
  } catch { return null; }
  const text = git(['show', `${base}:${path}`], quiet);
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${path} on ${base} is ${text.length} bytes that do not parse as JSON`
      + ` (${error.message}), so this branch's ledger was never compared with it.`);
  }
}

const kindsIn = (source) => [...source.matchAll(/`([a-z][^`$:]+): \$\{/g)].map(([, kind]) => kind);

/**
 * The kinds of fault this branch teaches a detector: it may list what the screens show on its first day. A kind the
 * base already looks for has had that day, and keeps its words: the ledgers name a fault by them.
 */
export function newKinds(cwd, base, detector) {
  requireCwd(cwd);
  const old = new Set(kindsIn(git(['show', `${base}:${detector}`], { cwd, stdio: ['ignore', 'pipe', 'ignore'] })));
  const now = kindsIn(readFileSync(join(cwd, detector), 'utf8'));
  const gone = [...old].filter((kind) => !now.includes(kind));
  if (gone.length) throw new Error(`${detector} no longer says "${gone.join('", "')}": keep the words of a kind of fault`);
  return now.filter((kind) => !old.has(kind));
}

/** Whether an entry, "<screen>: <width>px, <kind>: <what it is on>" as `ledgerGrowth` writes it, is of one of these kinds. */
export const isOfKind = (entry, kinds) => kinds.some((kind) => entry.replace(/^[^:]+: (\d+px, )?/, '').startsWith(`${kind}: `));

/**
 * The ledger as it stands in the working tree, or null if it is gone or unreadable. This
 * is the "after" side on purpose: in CI it is the commit, and locally it is the edit you
 * have not committed yet, so the growth shows up before you push rather than in the queue.
 */
export function ledgerOnDisk(cwd, path) {
  try { return JSON.parse(readFileSync(join(cwd, path), 'utf8')); } catch { return null; }
}
