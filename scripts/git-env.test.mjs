import { ESLint } from 'eslint';

import { strict as assert } from 'node:assert';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { git, gitEnv, requireCwd, trackedFiles } from './eslint/git-env.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// Every scan here asks Git which files are tracked, and Git answers about the repository
// its environment names before the one `cwd` names. Two reviews found the two halves of
// that: one scan called Git raw, so `GIT_DIR` chose its tree, and another called this
// helper with no `cwd`, so the process's directory did — from `apps/web` it listed 35
// files, passed, and said nothing. Neither failure is loud; both return a shorter list.
//
// `no-restricted-syntax` on `scripts/**` keeps the raw call out (eslint/non-web.mjs, asked
// of the parser, not of the text). This file holds the other half.
test('Git refuses to run without a working directory', () => {
  assert.throws(() => git(['ls-files']), /needs a cwd/);
  assert.throws(() => requireCwd(undefined), /needs a cwd/);
  assert.equal(requireCwd(ROOT), ROOT);
});

test('Git answers about the checkout at cwd, whatever the environment says', () => {
  // `GIT_DIR` pointed at something that is not a repository: a raw `git ls-files` fails
  // outright, and a raw `git` pointed at a real other repository answers about that one.
  // Either way the answer is not this tree, and neither failure is loud.
  const before = process.env.GIT_DIR;
  try {
    process.env.GIT_DIR = join(ROOT, 'scripts');
    assert.ok(!('GIT_DIR' in gitEnv()), 'gitEnv still carries GIT_DIR');
    const listed = git(['ls-files', 'scripts'], { cwd: ROOT }).split('\n').filter(Boolean);
    assert.ok(listed.length > 10,
      `only ${listed.length} scripts listed with GIT_DIR set: the environment chose the tree`);
  } finally {
    if (before === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = before;
  }
});

// The third way a scan reads a tree and finds nothing: Git quotes a path holding a byte
// outside ASCII, so a scan splitting on newlines asks for a filename with quotation marks
// in it, cannot open it, and passes. A review found two scans here doing exactly that.
test('a tracked path outside ASCII is listed, not quoted away', () => {
  const dir = mkdtempSync(join(tmpdir(), 'blast-tracked-'));
  try {
    git(['init', '--quiet'], { cwd: dir });
    const name = 'caf\u00e9.ts';
    writeFileSync(join(dir, name), 'export const a = 1;\n');
    git(['add', '--all'], { cwd: dir });
    assert.deepEqual(trackedFiles(dir), [name]);

    // And what a newline split reads instead, which is the whole point: a name that is not
    // a file, so the scan reads nothing and says nothing.
    const quoted = git(['ls-files'], { cwd: dir }).split('\n').filter(Boolean);
    assert.notDeepEqual(quoted, [name], 'Git no longer quotes this path, so the pin is moot');
    assert.ok(!existsSync(join(dir, quoted[0])),
      `${quoted[0]} opened as a file, so this no longer shows what quoting costs`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// And the rule that keeps a raw call out in the first place, which lives in the ESLint
// config (`eslint/non-web.mjs`). Nothing pinned its wiring: deleting the block from the
// exported list left `eslint .` clean, and flat config lets a later block replace a rule's
// options outright, which this repository has been bitten by before. So the question goes
// to the real configuration, over a file that is never written.
//
// The planted source is built from pieces because the rule would otherwise report this
// file: a string naming git as its first word is what it matches, and that is deliberate.
const PLANTED = `execSync('${'g'}it ls-files');\n`;

test('the rule keeping raw git out of these scans is still wired up', async () => {
  const eslint = new ESLint({ cwd: ROOT });
  const [result] = await eslint.lintText(PLANTED, { filePath: join(ROOT, 'scripts/zz-probe.mjs') });
  const reported = result.messages.map(({ ruleId }) => ruleId);
  assert.ok(reported.includes('no-restricted-syntax'),
    `a raw git call under scripts/ reported ${reported.join(', ') || 'nothing'}. The `
    + 'gitThroughHelper block in eslint/non-web.mjs is missing from the exported config, or '
    + "a later block has replaced no-restricted-syntax for these files.");
});
