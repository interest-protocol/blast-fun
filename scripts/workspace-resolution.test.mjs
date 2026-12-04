// A worktree that borrows another worktree's `node_modules` by symlink gets that
// worktree's workspace packages with it. The link inside the borrowed tree is relative
// (`node_modules/@blast/core -> ../../packages/core`), so it resolves from the LENDER's
// root: every `@blast/core` import then reads the lender's source, not this checkout's.
//
// Nothing fails when that happens. The tests run, and they test the wrong files. Here it
// cost a full 40-minute suite run and 21 phantom failures to notice, which is why this is
// a check and not a sentence in AGENTS.md: the shape of the bug is that nobody looks.
//
// Fix a failure with a nearer override rather than a reinstall. Node checks
// `apps/node_modules` before the root, so these win while the borrowed third-party
// dependencies keep working:
//   mkdir -p apps/node_modules/@blast packages/node_modules/@blast scripts/node_modules/@blast
//   for s in apps packages scripts; do
//     for p in packages/core packages/server apps/web apps/workers apps/backend-api; do
//       ln -sfn "../../../$p" "$s/node_modules/@blast/$(basename "$p")"
//     done
//   done
// `scripts` is in that list because the gate's own test script globs
// `scripts/**/*.test.ts`, and those files resolve from the repository root, where the
// borrowed link still points at the lender. Do not try to fix the root by writing into
// `node_modules/@blast` itself: when the root `node_modules` is a borrowed symlink, that
// writes into the lending worktree and clobbers its links.
// Every @blast package needs a link, not only the two the app imports directly: the apps
// are @blast packages too, and leaving them out is what made this check keep failing when
// it was first written.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'));

function workspaceDirs() {
  return ['apps', 'packages'].flatMap((group) => {
    const base = join(ROOT, group);
    if (!existsSync(base)) return [];
    return readdirSync(base, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(base, entry.name, 'package.json')))
      .map((entry) => join(base, entry.name));
  });
}

/**
 * Every directory a test actually imports from. The workspace roots are not enough: the
 * gate runs `scripts/**` too, and those files resolve from the repository root rather
 * than through any workspace, which is how three migration tests read the lender's source
 * while this check was passing. Deriving the list means a test added anywhere is covered
 * without touching this file.
 */
function testDirs() {
  return [...new Set(
    execFileSync('git', ['ls-files', '-z', '*.test.ts', '*.test.tsx', '*.test.mjs', '*.test.js'],
      { cwd: ROOT, encoding: 'utf8' })
      .split('\0').filter(Boolean)
      .map((file) => dirname(join(ROOT, file))),
  )];
}

const packageName = (dir) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name;

/** The directory Node would load `name` from, starting the walk at `fromDir`. */
function resolvePackageDir(fromDir, name) {
  let dir = fromDir;
  for (;;) {
    const candidate = join(dir, 'node_modules', name);
    if (existsSync(candidate)) return realpathSync(candidate);
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

const inside = (path) => path === ROOT || path.startsWith(ROOT + sep);

test('every workspace package resolves to this checkout, not a borrowed one', () => {
  const workspaces = workspaceDirs();
  const owned = workspaces.filter((dir) => packageName(dir).startsWith('@blast/'));
  const consumers = [...new Set([...workspaces, ...testDirs()])];
  assert.ok(workspaces.length >= 4, `only ${workspaces.length} workspaces found; the walk is wrong`);
  assert.ok(owned.length >= 2, `only ${owned.length} @blast packages found; the walk is wrong`);
  assert.ok(consumers.length >= 100, `only ${consumers.length} test directories found; the walk is wrong`);

  const wrong = [];
  for (const consumer of consumers) {
    for (const dir of owned) {
      const name = packageName(dir);
      const found = resolvePackageDir(consumer, name);
      if (found === null) continue; // not installed anywhere above this consumer
      if (!inside(found)) wrong.push(`${consumer.slice(ROOT.length + 1)} reads ${name} from ${found}`);
    }
  }
  assert.deepEqual(wrong, [],
    'a workspace package resolves outside this checkout, so these tests would read another\n'
    + "worktree's source. See the top of this file for the fix:\n  "
    + wrong.join('\n  '));
});
