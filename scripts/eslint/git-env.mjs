// Git takes its repository from the environment before it takes it from `cwd`. With
// `GIT_DIR` or `GIT_WORK_TREE` set — which a hook, a wrapper script or another worktree's
// tooling can do — `git ls-files` lists THAT repository and the `cwd` we passed is
// ignored. Every scan in this directory is meant to read this checkout and nothing else,
// and a scan pointed elsewhere does not fail: it returns a shorter list, which is how a
// check passes by reading the wrong tree.
import { execFileSync } from 'node:child_process';

// The variables that select Git's repository, work tree, index or object store.
const LOCATION = [
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES',
];

// The environment also chooses Git's CONFIGURATION, by two routes that are not alike.
// `GIT_CONFIG_COUNT` with its key and value pairs, and `GIT_CONFIG_PARAMETERS`, are read
// as if each had been given on the command line, so they outrank a repository's own
// config; `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_SYSTEM` REPLACE the files Git would read, at
// those files' own lower precedence, and `GIT_CONFIG_NOSYSTEM` switches the system file
// off. Two settings reached this way change what a scan sees: `core.quotePath` decides
// whether a path comes back escaped, and `diff.renames` decides whether a move is a move.
//
// What this stripping is and is not worth, measured rather than assumed:
//
//   - Every production call here already passes `-z` and `-M`, and a flag overrules both
//     settings from ANY source. So the scans were never the exposure; what the stripping
//     protects is the throwaway repositories in the tests, which ask Git for defaults.
//   - It closes the environment route only. `~/.gitconfig` still reaches every call, which
//     is how a test of this very helper went red on a machine whose global config says
//     `quotePath = false`. A test that needs a value pins it in its own repository.
//   - It also removes a caller's own isolation — `GIT_CONFIG_GLOBAL=/dev/null` no longer
//     reaches Git — and in a container where the checkout belongs to another user and
//     `safe.directory` arrives by environment, `trackedFiles` throws "dubious ownership"
//     (loud) while `baseRef` goes null and the growth comparisons skip (quiet).
//
// It stays, for the same reason `GIT_DIR` goes: a scan must read the tree it was pointed
// at, not a configured view of it. The trade is written down instead of discovered.
const configures = (name) => name.startsWith('GIT_CONFIG');

/** The process environment with the variables that choose Git's tree or settings removed. */
export function gitEnv() {
  const env = { ...process.env };
  for (const name of LOCATION) delete env[name];
  for (const name of Object.keys(env)) if (configures(name)) delete env[name];
  return env;
}

/**
 * Throws unless a working directory was named.
 *
 * Stripping the environment is only half of it: the scan that asked for the tracked files
 * with no `cwd` at all passed from `apps/web` having listed 35 files instead of 4,757, and
 * a shorter list is exactly how one of these checks passes by reading the wrong tree. So
 * `cwd` is required rather than defaulted — a default would make the quiet answer the easy
 * one again.
 */
export function requireCwd(cwd) {
  if (cwd) return cwd;
  throw new Error('git needs a cwd: without one it reads whichever repository the process'
    + ' happens to be sitting in, and answers about that one instead.');
}

/**
 * The tracked files under `paths` (or the whole checkout), one per entry.
 *
 * `-z` is not a detail. Without it Git QUOTES a path holding a byte outside ASCII —
 * `"apps/web/src/caf\303\251.ts"`, with the quotes in the output — so every scan that
 * splits on newlines reads a name no file has, finds nothing to read, and passes. Two
 * scans here were doing that; this exists so the next one cannot.
 */
export function trackedFiles(cwd, paths = []) {
  return git(['ls-files', '-z', ...paths], { cwd }).split('\0').filter(Boolean);
}

// The same escaping `trackedFiles` exists to avoid is not peculiar to `ls-files`: Git
// escapes a path on output from every listing it has — `--name-only`, `--name-status`,
// `--porcelain`, `--raw` — unless asked for `-z`. These are one output under several
// names, and `--name-status` is the second caller that had to learn it (a rename into such
// a path rewrote a ledger entry to Git's spelling of it rather than the file's).
//
// The ESLint rule on `scripts/**` makes every call come through this function, so the
// question can be asked once, here, of the arguments themselves: a listing of paths
// without `-z` is REFUSED. It is the move the rest of this PR keeps arriving at — where a
// guard cannot make the answer right it can still decline to give a wrong one — and it
// costs nothing, because every reader here wants literal paths.
const LISTS_PATHS = new Set(['ls-files', '--name-only', '--name-status', '--porcelain', '--raw']);

/** Throws if these arguments ask Git to list paths in the spelling it escapes. */
export function requireNulSeparated(args) {
  if (!args.some((arg) => LISTS_PATHS.has(arg)) || args.includes('-z')) return;
  throw new Error('a Git listing of paths needs -z: without it Git escapes a path holding'
    + ' a byte outside ASCII, and the scan reads a name that no file has.');
}

// One test has to ASK for the escaped spelling, because it exists to show what the
// quoting costs. That makes it a way past the refusal above, and a documented way past a
// check is an inline disable: the next caller to hit a quoting error has a named escape
// and this comment telling them where it is. A count pin would make a second one a red
// test; a key nobody else can hold makes a second one impossible. This symbol is not
// exported, so `quoted: true` from any other module is just an unknown value and the
// refusal still applies.
const QUOTED = Symbol('the escaped listing, for the test that shows what quoting costs');

/**
 * The tracked files as Git SPELLS them, quoting and all — the one unguarded listing.
 *
 * It is a function rather than an option so that the hatch is this shape and no other:
 * `ls-files` over one `cwd`, and nothing a caller can widen into an arbitrary listing.
 */
export function quotedListing(cwd) {
  return git(['ls-files'], { cwd, quoted: QUOTED });
}

/** `git`, reading the checkout at `cwd` whatever the environment says. */
export function git(args, { quoted, ...options } = {}) {
  requireCwd(options.cwd);
  if (quoted !== QUOTED) requireNulSeparated(args);
  return execFileSync('git', args, { encoding: 'utf8', ...options, env: gitEnv() });
}
