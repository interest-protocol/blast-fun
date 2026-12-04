// The ledgers are the only way a file is excused from one of our own ESLint rules, and
// they only shrink. An inline comment is a second way, and it is invisible to all three
// guards: the entry is not in the ledger, so the ceiling does not count it and the growth
// check cannot see it. One comment line silently removes a file from a check that the PR
// adding it has just proved it needs.
//
// The text scan these rules replaced read disable comments as ordinary lines and flagged
// the copy under them. Moving to a real ESLint rule is what opened this door.
//
// A false positive from one of our rules is a bug in the rule, to be fixed in the rule.
// It is not a reason to exempt a file, which is why there is no escape hatch here.
//
// A first version of this file matched the comment TEXT, and a review walked three
// everyday shapes past it: a `-- reason` after a bare disable (house style — 19 of the 41
// disables in this tree carry one), a `/* eslint rule: "off" */` config comment, which
// contains no "disable" at all, and a rule named on the second line of a block comment.
// So the comments are PARSED now: find the directive, take its body whole, cut the reason
// off, and read the rule list.
import { ESLint } from 'eslint';

import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { comments, directives, mentions } from './eslint/directives.mjs';
import { PLUGIN_SOURCES } from './eslint/non-web.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const tracked = (...paths) =>
  execFileSync('git', ['ls-files', ...paths], { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);

const SOURCE = /\.(?:tsx?|mts|cts|mjs|cjs|jsx?)$/;
const files = tracked('apps', 'packages', 'scripts').filter((file) => SOURCE.test(file));

// Built from PLUGIN_SOURCES so a third plugin joins this scope with the rest, rather
// than being watched by name while its files go unwatched.
const OURS = new RegExp(`^(?:${Object.keys(PLUGIN_SOURCES).join('|')})/`);
const enabled = (severity) => {
  const level = Array.isArray(severity) ? severity[0] : severity;
  return level === 2 || level === 'error' || level === 1 || level === 'warn';
};

/**
 * The files one of our own rules actually runs on, asked of the real config rather than
 * guessed from a glob. A blanket disable can only hide one of our findings where one of
 * our rules runs, and the config is the only thing that knows where that is — so this
 * tracks a config change on its own instead of drifting from one.
 */
async function inOurScope() {
  const eslint = new ESLint();
  const scope = [];
  for (const file of files) {
    const config = await eslint.calculateConfigForFile(file);
    const rules = config?.rules ?? {};
    if (Object.keys(rules).some((rule) => OURS.test(rule) && enabled(rules[rule]))) {
      scope.push(file);
    }
  }
  return scope;
}

// Built at run time, so this file does not match its own search — the same reason the
// scanner builds its fixtures rather than exempting the file that holds them.
const DISABLE = `eslint-${'disable'}`;

const read = (file) => readFileSync(join(ROOT, file), 'utf8');

/**
 * The directives in one tracked file, named when it cannot be parsed.
 *
 * A parse failure is a real answer — see `comments` — but on its own it arrives as a
 * TSError about a column number, which is a mystery to whoever is adding the file. The
 * one shape the parser is configured to miss is a TypeScript `<T>x` cast, so the message
 * says so.
 */
function directivesIn(file, source = read(file)) {
  try {
    return directives(source);
  } catch (error) {
    throw new Error(
      `${file} does not parse, so this scan cannot tell whether it switches off one of our\n`
      + 'rules. If it holds a TypeScript `<T>x` cast, write it as `x as T`, which this repo\n'
      + `uses everywhere else. Otherwise fix the syntax error.\n\n${error.message}`,
      { cause: error });
  }
}

test('no file switches off one of our own rules inline', () => {
  const plugins = Object.keys(PLUGIN_SOURCES);
  assert.ok(plugins.length > 0, 'no plugins found to check');
  const found = [];
  for (const file of files) {
    for (const { body } of directivesIn(file)) {
      const plugin = plugins.find((name) => mentions(body, name));
      if (plugin) found.push(`${file} names ${plugin}/ in an eslint directive`);
    }
  }
  assert.deepEqual(found, [], `Fix the rule instead:\n${found.join('\n')}`);
});

// Scoped to where our rules run. One file outside it, a 360-line procedural artwork
// module adapted from a handoff kit and pinned against drift by its own test, carries a
// blanket `/* eslint-disable */` from before this work. None of our rules runs on it, so
// it cannot be hiding one of our findings, and it is not this PR's to rewrite.
test('no file our rules run on carries a disable that names no rule', async () => {
  const scope = await inOurScope();
  assert.ok(scope.length > 1000, `our rules run on only ${scope.length} files`);
  const found = [];
  for (const file of scope) {
    for (const { kind, rules } of directivesIn(file)) {
      if (kind.startsWith(DISABLE) && rules.length === 0) {
        found.push(`${file} disables every rule, ours included`);
      }
    }
  }
  assert.deepEqual(found, [], `Name the rule being disabled:\n${found.join('\n')}`);
});

// Both searches above pass on an empty list, so the list must be real.
test('the scan reads the tree, so it cannot pass by reading nothing', () => {
  assert.ok(files.length > 2000, `only ${files.length} files scanned`);
  const seen = files.filter((file) => directivesIn(file).length > 0);
  assert.ok(seen.length > 20, `only ${seen.length} files carry any directive at all`);
});

test('every shape a review walked past the first version is caught', () => {
  const plugin = Object.keys(PLUGIN_SOURCES)[0];
  const rule = `${plugin}/ui-language`;
  const ours = (source) =>
    directives(source).some(({ rules }) => rules.some((name) => name.startsWith(`${plugin}/`)));
  const bare = (source) =>
    directives(source).some(({ kind, rules }) => kind.startsWith(DISABLE) && rules.length === 0);

  // Named, in every spelling. The quoted ones are the spelling ESLint's own "Configure
  // Rules" page uses for a plugin rule, and they walked past the version that read names.
  assert.ok(ours(`/* eslint "${rule}": "off" */`));
  assert.ok(ours(`/* eslint '${rule}': "off" */`));
  assert.ok(ours(`/* eslint {"${rule}": "off"} */`));
  assert.ok(ours(`// ${DISABLE}-next-line "${rule}" -- copy is fine here`));
  assert.ok(ours(`/* eslint no-shadow: "error",\n   "${rule}": "off" */`));
  // A rule hidden behind an option string that itself contains `--`. ESLint ends the rule
  // list at whitespace-dashes-whitespace, so cutting at any `--` hid what followed.
  assert.ok(ours(`/* eslint no-restricted-syntax: ["error", {"message": "a--b"}], ${rule}: "off" */`));
  assert.ok(ours(`// ${DISABLE}-next-line ${rule}\n<p>Indexing</p>`));
  assert.ok(ours(`/* ${DISABLE} ${rule} -- a reason */`));
  assert.ok(ours(`// ${DISABLE}-line ${rule}`));
  // A rule on the second line of a block comment.
  assert.ok(ours(`/* ${DISABLE} sonarjs/cognitive-complexity,\n   ${rule} */`));
  // A config comment, which holds no "disable" at all.
  assert.ok(ours(`/* eslint ${rule}: "off" */`));
  assert.ok(ours(`/* eslint\n  ${rule}: ["off"] */`));

  // Bare, including with the reason that defeated the first version.
  assert.ok(bare(`// ${DISABLE}-next-line\nconst a = 1;`));
  assert.ok(bare(`// ${DISABLE}-next-line -- copy is fine here`));
  assert.ok(bare(`/* ${DISABLE} -- generated */`));
  assert.ok(bare(`/* ${DISABLE} */`));
  // JavaScript ends a line on more than LF, so these are bare too.
  assert.ok(bare(`// ${DISABLE}-next-line\u2028react-hooks/exhaustive-deps`));
  assert.ok(bare(`// ${DISABLE}-next-line\rreact-hooks/exhaustive-deps`));
  // A quoted rule name is still a named rule, so this is NOT bare.
  assert.ok(!bare(`// ${DISABLE}-next-line "react-hooks/exhaustive-deps"`));

  // And the shapes that must stay quiet: another plugin's rule, and no directive at all.
  assert.ok(!ours(`// ${DISABLE}-next-line @next/next/no-img-element`));
  assert.ok(!bare(`// ${DISABLE}-next-line react-hooks/exhaustive-deps`));
  assert.ok(!bare(`// ${DISABLE}-next-line react-hooks/exhaustive-deps -- a reason`));
  assert.ok(!ours('// a comment about eslint and our rules'));
  assert.ok(!bare(`// eslint-env node`));
  assert.ok(!bare(`/* eslint-enable */`));
});

// Both reviewers found the same hole here, and it failed OPEN: a string containing
// `/* eslint x` opened a comment that was not a comment, and the match ran to the next
// `*/`, swallowing a REAL directive below it. Comments are scanned now rather than
// matched, so a `/*` inside quotes is not a comment and the real one is still found.
// A parse failure must say which file and what to do. On its own it arrives as a TSError
// about a column number, and a check nobody can act on is a check somebody switches off.
test('a file that does not parse is named, with the one shape that causes it', () => {
  assert.throws(
    () => directivesIn('apps/web/src/example.ts', `/* ${DISABLE}`),
    (error) => {
      assert.match(error.message, /apps\/web\/src\/example\.ts/, 'the file is not named');
      assert.match(error.message, /does not parse/);
      assert.match(error.message, /x as T/, 'the message does not say how to fix the likely cause');
      return true;
    });
  // ...and a file that parses still goes through unchanged.
  assert.deepEqual(directivesIn('apps/web/src/example.ts', 'const a = 1;'), []);
});

test('a directive is read from comments, not from text that looks like one', () => {
  const plugin = Object.keys(PLUGIN_SOURCES)[0];
  const bare = (source) =>
    directives(source).some(({ kind, rules }) => kind.startsWith(DISABLE) && rules.length === 0);

  // The hole: the real directive must survive a string that opens a comment above it.
  assert.ok(bare(`const note = "/* ${DISABLE} x";\n/* ${DISABLE} */\nconst y = 1;`),
    'a string above a real blanket disable must not swallow it');
  assert.ok(bare(`const t = \`a \${x["/*"]} b\`;\n/* ${DISABLE} */`));
  assert.ok(bare(`const q = a / b; /* ${DISABLE} */`));
  assert.ok(directives(`const r = /\\/\\*/; // ${DISABLE}-next-line ${plugin}/ui-language`)
    .some(({ body }) => mentions(body, plugin)), 'a regex literal is not a comment');

  // The mirror image: a directive quoted inside a string is not a directive.
  assert.deepEqual(comments(`const s = "/* ${DISABLE} */";`), []);
  assert.ok(!bare(`const s = "/* ${DISABLE} */";`));
  assert.ok(!bare(`const s = '// ${DISABLE}-next-line';`));

  // An unterminated block comment does not parse, and the scan says so rather than
  // returning an empty list. ESLint reports a fatal error for such a file and runs no
  // rules on it, so it cannot be hiding one of our findings — but a scan that passes
  // quietly over a file it could not read is how a scan starts missing things.
  assert.throws(() => bare(`/* ${DISABLE}`));

  // A template hole is ordinary code, so a comment inside one is a real comment to
  // ESLint. Jumping over the hole lost it, which fails open; the hole is walked.
  assert.ok(bare('const t = `a ${/* ' + DISABLE + ' */ y} b`;'));
  assert.ok(bare('const t = `a ${`b ${/* ' + DISABLE + ' */ z}`} c`;'));
  assert.ok(bare('const t = `a ${// ' + DISABLE + '-next-line\ny} b`;'));
  // ...while a string inside a hole is still a string.
  assert.ok(!bare('const t = `a ${x["/* ' + DISABLE + ' */"]} b`;'));

  // The three shapes the hand-written scanner disagreed with, every one of them failing
  // open. Whether a `/` is division or the start of a regex is the parser's to know and
  // not a character's: a regex inside a template hole miscounted the hole's braces, a
  // regex after `return` was read as division, and JSX text holding `1/*2` opened a
  // block comment that ran to the next `*/`, swallowing the real directive below it.
  assert.ok(bare('const t = `a ${/[{]/.test(x) ? 1 : 2}`;\n/* ' + DISABLE + ' */'));
  assert.ok(bare('function f() { return /}"/; }\n/* ' + DISABLE + ' */'));
  assert.ok(bare('const a = <p>ratio 1/*2</p>;\n/* ' + DISABLE + ' */\nconst b = 1;'));
  // A URL in JSX text is text, not a line comment swallowing the rest of its line.
  assert.ok(bare('const a = <p>at https://x.com/a</p>; /* ' + DISABLE + ' */'));
});
