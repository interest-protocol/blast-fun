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

import { PLUGIN_SOURCES } from './eslint/non-web.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const tracked = (...paths) =>
  execFileSync('git', ['ls-files', ...paths], { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);

const SOURCE = /\.(?:tsx?|mts|cts|mjs|cjs|jsx?)$/;
const files = tracked('apps', 'packages', 'scripts').filter((file) => SOURCE.test(file));

const OURS = /^blast-(?:ui|text)\//;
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
const KIND = `${DISABLE}(?:-next-line|-line)?|eslint`;
// A `//` directive ends at the newline; a `/*` one at `*/`, and may span lines.
const LINE = new RegExp(`//\\s*(${KIND})(?![\\w-])([^\\n]*)`, 'g');
const BLOCK = new RegExp(`/\\*\\s*(${KIND})(?![\\w-])([\\s\\S]*?)\\*/`, 'g');

/**
 * The rules a directive body names. `-- reason` is cut first, because a reason may hold
 * anything; `rule: "off"` keeps only the rule, because that is a config comment's shape.
 */
export function ruleNames(body) {
  return body.split('--')[0]
    .split(',')
    .map((part) => part.trim().replace(/\s*:[\s\S]*$/, '').trim())
    .filter(Boolean);
}

/** Every rule-silencing directive in a file, as { kind, rules }. */
export function directives(source) {
  const found = [];
  for (const pattern of [LINE, BLOCK]) {
    for (const [, kind, body] of source.matchAll(pattern)) {
      found.push({ kind, rules: ruleNames(body ?? '') });
    }
  }
  return found;
}

const read = (file) => readFileSync(join(ROOT, file), 'utf8');

test('no file switches off one of our own rules inline', () => {
  const plugins = Object.keys(PLUGIN_SOURCES);
  assert.ok(plugins.length > 0, 'no plugins found to check');
  const found = [];
  for (const file of files) {
    for (const { rules } of directives(read(file))) {
      for (const rule of rules) {
        const plugin = plugins.find((name) => rule.startsWith(`${name}/`));
        if (plugin) found.push(`${file} switches off ${rule}`);
      }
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
    for (const { kind, rules } of directives(read(file))) {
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
  const seen = files.filter((file) => directives(read(file)).length > 0);
  assert.ok(seen.length > 20, `only ${seen.length} files carry any directive at all`);
});

test('every shape a review walked past the first version is caught', () => {
  const plugin = Object.keys(PLUGIN_SOURCES)[0];
  const rule = `${plugin}/ui-language`;
  const ours = (source) =>
    directives(source).some(({ rules }) => rules.some((name) => name.startsWith(`${plugin}/`)));
  const bare = (source) =>
    directives(source).some(({ kind, rules }) => kind.startsWith(DISABLE) && rules.length === 0);

  // Named, in every spelling.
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

  // And the shapes that must stay quiet: another plugin's rule, and no directive at all.
  assert.ok(!ours(`// ${DISABLE}-next-line @next/next/no-img-element`));
  assert.ok(!bare(`// ${DISABLE}-next-line react-hooks/exhaustive-deps`));
  assert.ok(!bare(`// ${DISABLE}-next-line react-hooks/exhaustive-deps -- a reason`));
  assert.ok(!ours('// a comment about eslint and our rules'));
  assert.ok(!bare(`// eslint-env node`));
  assert.ok(!bare(`/* eslint-enable */`));
});
