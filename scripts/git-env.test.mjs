import { ESLint, Linter } from 'eslint';

import { strict as assert } from 'node:assert';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  git, gitEnv, quotedListing, requireCwd, requireNulSeparated, trackedFiles,
} from './eslint/git-env.mjs';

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

// And the environment chooses Git's CONFIGURATION as well as its tree, with `-c`-level
// precedence that a repository's own config cannot beat. `core.quotePath=false` turns off
// the escaping the `-z` work is about; `diff.renames=false` turns a rename into a delete
// and an add, so every ledger entry on a moved file reads as a brand new allowance.
test('Git answers with our settings, not the environment\u2019s', () => {
  const vars = {
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'core.quotePath', GIT_CONFIG_VALUE_0: 'false',
    GIT_CONFIG_KEY_1: 'diff.renames', GIT_CONFIG_VALUE_1: 'false',
  };
  const saved = Object.keys(vars).map((name) => [name, process.env[name]]);
  try {
    Object.assign(process.env, vars);
    assert.ok(!Object.keys(gitEnv()).some((name) => name.startsWith('GIT_CONFIG')),
      'gitEnv still carries a GIT_CONFIG override');
    const dir = mkdtempSync(join(tmpdir(), 'blast-config-'));
    try {
      git(['init', '--quiet'], { cwd: dir });
      const name = 'caf\u00e9.ts';
      writeFileSync(join(dir, name), 'export const a = 1;\n');
      git(['add', '--all'], { cwd: dir });
      // The listing still comes back literal, which it would anyway; what the environment
      // must not be able to do is decide that for us.
      assert.deepEqual(trackedFiles(dir), [name]);
      assert.notDeepEqual(quotedListing(dir).split('\n').filter(Boolean), [name],
        'core.quotePath=false reached Git through the environment');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test('Git answers about the checkout at cwd, whatever the environment says', () => {
  // `GIT_DIR` pointed at something that is not a repository: a raw `git ls-files` fails
  // outright, and a raw `git` pointed at a real other repository answers about that one.
  // Either way the answer is not this tree, and neither failure is loud.
  const before = process.env.GIT_DIR;
  try {
    process.env.GIT_DIR = join(ROOT, 'scripts');
    assert.ok(!('GIT_DIR' in gitEnv()), 'gitEnv still carries GIT_DIR');
    const listed = trackedFiles(ROOT, ['scripts']);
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
    // Repository-local, because the demonstration below needs the quoting it is about and
    // `core.quotePath=false` in a developer's own config turns it off. A review ran this
    // under that setting and watched it go red for the one reason it is not about.
    git(['config', 'core.quotePath', 'true'], { cwd: dir });
    const name = 'caf\u00e9.ts';
    writeFileSync(join(dir, name), 'export const a = 1;\n');
    git(['add', '--all'], { cwd: dir });
    assert.deepEqual(trackedFiles(dir), [name]);

    // And what a newline split reads instead, which is the whole point: a name that is not
    // a file, so the scan reads nothing and says nothing.
    const quoted = quotedListing(dir).split('\n').filter(Boolean);
    assert.notDeepEqual(quoted, [name], 'Git no longer quotes this path, so the pin is moot');
    assert.ok(!existsSync(join(dir, quoted[0])),
      `${quoted[0]} opened as a file, so this no longer shows what quoting costs`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// `trackedFiles` fixed the two scans that were splitting `ls-files` on newlines, but that
// left the door rather than closing it: the next caller to ask Git for a listing forgets
// `-z` and gets the same silent wrong answer. `--name-status` WAS that next caller. Since
// the ESLint rule makes every call come through one function, the question is asked there,
// of the arguments — which is the only reason this can be a pin rather than a habit.
test('a Git listing of paths is refused unless it asks for NUL separators', () => {
  // One output, five spellings. Each is a real way to ask Git for paths, and each escapes.
  for (const flag of ['ls-files', '--name-only', '--name-status', '--porcelain', '--raw']) {
    assert.throws(() => git(['diff', flag], { cwd: ROOT }), /needs -z/, `${flag} was allowed`);
    assert.throws(() => requireNulSeparated([flag]), /needs -z/, `${flag} was allowed`);
  }
  // With `-z` it goes through, wherever in the arguments it sits.
  requireNulSeparated(['ls-files', '-z']);
  requireNulSeparated(['diff', '-M', '-z', '--name-status', 'HEAD']);
  // And a command that lists no paths is not the guard's business.
  requireNulSeparated(['rev-parse', 'HEAD']);
  requireNulSeparated(['cat-file', '-e', 'HEAD:x']);
  // And the way past it is a key no other module holds, not a flag any caller can set.
  // A documented flag would be an inline disable: the next caller to hit a quoting error
  // would have a named escape and the comment above telling them where it is.
  assert.throws(() => git(['ls-files'], { cwd: ROOT, quoted: true }), /needs -z/,
    'a boolean opens the hatch, so every caller has one');
  assert.throws(() => git(['ls-files'], { cwd: ROOT, quoted: Symbol('quoted') }), /needs -z/,
    'any symbol opens the hatch');
  // The one hatch there is, and it is `ls-files` over a cwd and nothing wider.
  assert.ok(quotedListing(ROOT).length > 0);
});

// Closing the hatch with a module-private key is only as good as the key staying private,
// and a mutation found that nothing said so: `export const QUOTED` left every test above
// green while handing every module the key back. Asking by NAME would miss a rename, so
// this asks the module what it exports and tries each symbol. It passes when there are no
// symbol exports at all, which is the state it is defending — the proof that it can fail
// is the mutation: exporting the key turns this red, whatever the key is called.
test('no export of the helper opens the escaped-listing hatch', async () => {
  const helper = await import('./eslint/git-env.mjs');
  const symbols = Object.entries(helper).filter(([, value]) => typeof value === 'symbol');
  for (const [name, key] of symbols) {
    assert.throws(() => git(['ls-files'], { cwd: ROOT, quoted: key }), /needs -z/,
      `the export ${name} opens the hatch, so every module holds the key`);
  }
  // And the hatch is reached through the one function that bounds it, which is what makes
  // the absence above mean something rather than meaning there is no hatch.
  assert.equal(typeof helper.quotedListing, 'function');
});

// One more door, and this one is in the LANGUAGE rather than in this code. `Symbol.for`
// puts its symbol in the cross-realm global registry, where anyone who knows the
// description can recreate it: `Symbol.for(d) === Symbol.for(d)`. So a key written
// `Symbol.for('…')` would read as private, be held by every module, and leave the export
// test above GREEN — nothing is exported, so there is nothing to enumerate.
//
// The first two versions of this test asked whether particular strings were unregistered:
// one read them with a regex and could not fail at all, because it paired apostrophes
// across a file whose COMMENTS contain apostrophes, so the description was never among
// them; the second parsed the file, which worked, but was still a question with grammar in
// it — sound only while the candidate set is complete, propped up with a count floor and a
// sentinel, and blind to a description assembled rather than written
// (`Symbol.for('the escaped ' + 'listing')`).
//
// The question with no grammar in it is ABSENCE of the construct: this file contains no
// member access named `for` at all. Red for every spelling of the description, including a
// computed one, because it never looks at the description — and it asks about `for` rather
// than about `Symbol.for` so that `Symbol['for']` and a `const S = Symbol` alias are the
// same answer. Same move as asking only whether the plugin's prefix appears anywhere in a
// directive.
function memberNames(code) {
  const linter = new Linter();
  linter.verify(code, { languageOptions: { ecmaVersion: 'latest', sourceType: 'module' } });
  const found = [];
  const skip = new Set(['parent', 'tokens', 'comments']);
  const walk = (node) => {
    if (node.type === 'MemberExpression') {
      found.push(node.computed ? node.property.value : node.property.name);
    }
    for (const [key, child] of Object.entries(node)) {
      if (skip.has(key) || !child || typeof child !== 'object') continue;
      for (const value of Array.isArray(child) ? child : [child]) {
        if (value && typeof value.type === 'string') walk(value);
      }
    }
  };
  walk(linter.getSourceCode().ast);
  return found;
}

test('the escaped-listing key cannot come from the global symbol registry', () => {
  const members = memberNames(readFileSync(join(ROOT, 'scripts/eslint/git-env.mjs'), 'utf8'));
  // One sentinel, for the walk and not for the candidate set: a parse that silently found
  // nothing would pass the assertion below by having nothing to report.
  assert.ok(members.includes('includes'), 'the walk found no member access this file has');
  assert.deepEqual(members.filter((name) => name === 'for'), [],
    'a `for` member access: a key from the global registry is one every module can rebuild');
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
