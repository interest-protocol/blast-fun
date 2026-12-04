// A ceiling bounds how big a ledger is. It does not stop a ledger from changing what it
// holds: remove one entry, add another, and the count is identical, so a brand new
// violation is silenced by a list that looks the same size as before. That is the hole a
// ceiling leaves, and this closes it by comparing the ledger against the copy on the
// branch we are merging into. An entry may record an old violation; it may not silence a
// new one.
//
// The shape is taken from `scripts/ssr-style.test.mjs` on fix/ssr-style-props, so the two
// read the same way. The comparison is pure and unit-tested; only the base ref is I/O.
import { execFileSync } from 'node:child_process';

/** A ledger as named lists of entries, whatever shape the file on disk has. */
export function lists(ledger) {
  if (Array.isArray(ledger)) return { allowed: ledger };
  const named = {};
  for (const [key, value] of Object.entries(ledger)) {
    if (Array.isArray(value)) named[key] = value;
    // `{ name: [file, ...] }`, as the identity ledger pins declaring files: a new file
    // under an existing name is a new allowance, so it has to be an entry of its own.
    else if (value && typeof value === 'object') {
      named[key] = Object.entries(value).flatMap(([name, files]) =>
        (Array.isArray(files) ? files : [files]).map((file) => `${name} -> ${file}`));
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
 * `fetch-depth: 2` in contributor.yml checks out the generated merge commit and its first
 * parent, and that parent is the base branch as GitHub merged it — the same base the
 * workflow hands react-doctor. So a merge commit's first parent is the answer whenever
 * there is one, which covers a pull request run and a merge queue run alike. Locally,
 * `origin/main` stands in. `LEDGER_BASE` overrides both.
 */
export function baseRef(cwd) {
  if (process.env.LEDGER_BASE) return process.env.LEDGER_BASE;
  const git = (args) => execFileSync('git', args,
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    if (git(['rev-list', '--parents', '-n', '1', 'HEAD']).split(/\s+/).length > 2) return 'HEAD^1';
  } catch { /* not a repository with history: fall through */ }
  try {
    git(['rev-parse', '--verify', 'origin/main']);
    return 'origin/main';
  } catch { return null; }
}

/** The ledger as it stands on `base`, or null when that ref does not carry one. */
export function ledgerAt(cwd, base, path) {
  try {
    return JSON.parse(execFileSync('git', ['show', `${base}:${path}`],
      { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch { return null; }
}
