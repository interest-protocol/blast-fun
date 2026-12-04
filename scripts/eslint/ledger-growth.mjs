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
import { git } from './git-env.mjs';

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

/**
 * Every allowance a ledger gained, as "<list>: <entry>". Empty means it only shrank or
 * stayed the same, which is the property every "only shrinks" test name claims.
 */
export function ledgerGrowth(before, after) {
  const was = lists(before);
  return Object.entries(lists(after)).flatMap(([name, entries]) => {
    const had = new Set((was[name] ?? []).map(withoutLine));
    return entries.filter((entry) => !had.has(withoutLine(entry)))
      .map((entry) => `${name}: ${entry}`);
  });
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
 * Locally, `origin/main` stands in, and it is tried BEFORE any parent. `HEAD^1` only means
 * the base on a merge commit GitHub built: when you merge main into your own branch
 * yourself, `HEAD^1` is your branch and `HEAD^2` is main, the other way round. An earlier
 * version here took `HEAD^1` from the parent count alone, so after a local `git merge
 * origin/main` it compared each ledger against this branch's own previous commit and
 * reported no growth — three honest skips became three meaningless passes.
 *
 * `LEDGER_BASE` overrides everything.
 */
export function baseRef(cwd) {
  if (process.env.LEDGER_BASE) return process.env.LEDGER_BASE;
  const run = (args) => git(args, { cwd, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const resolves = (ref) => {
    try { run(['rev-parse', '--verify', ref]); return true; } catch { return false; }
  };
  const merged = () => {
    try { return run(['rev-list', '--parents', '-n', '1', 'HEAD']).split(/\s+/).length > 2; }
    catch { return false; }
  };
  const event = process.env.GITHUB_EVENT_NAME;
  if (event === 'merge_group' && resolves('HEAD^1')) return 'HEAD^1';
  if (event === 'pull_request' && merged()) return 'HEAD^1';
  if (resolves('origin/main')) return 'origin/main';
  return merged() ? 'HEAD^1' : null;
}

/** The ledger as it stands on `base`, or null when that ref does not carry one. */
export function ledgerAt(cwd, base, path) {
  try {
    return JSON.parse(git(['show', `${base}:${path}`],
      { cwd, stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch { return null; }
}

/**
 * The ledger as it stands in the working tree, or null if it is gone or unreadable. This
 * is the "after" side on purpose: in CI it is the commit, and locally it is the edit you
 * have not committed yet, so the growth shows up before you push rather than in the queue.
 */
export function ledgerOnDisk(cwd, path) {
  try { return JSON.parse(readFileSync(join(cwd, path), 'utf8')); } catch { return null; }
}
