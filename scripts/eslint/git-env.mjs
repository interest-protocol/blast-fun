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

/** The process environment with Git's repository-location variables removed. */
export function gitEnv() {
  const env = { ...process.env };
  for (const name of LOCATION) delete env[name];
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

/** `git`, reading the checkout at `cwd` whatever the environment says. */
export function git(args, options = {}) {
  requireCwd(options.cwd);
  return execFileSync('git', args, { encoding: 'utf8', ...options, env: gitEnv() });
}
