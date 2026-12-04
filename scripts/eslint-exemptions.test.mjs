// The ledgers are the only way a file is excused from one of our own ESLint rules, and
// they only shrink. An inline disable is a second way, and it is invisible to all three
// guards: the entry is not in the ledger, so the ceiling does not count it and the growth
// check cannot see it. One comment line silently removes a file from a check that the PR
// adding it has just proved it needs.
//
// The text scan these rules replaced read disable comments as ordinary lines and flagged
// the copy under them. Moving to a real ESLint rule is what opened this door, so the door
// is pinned shut here rather than argued about in prose.
//
// A false positive from one of our rules is a bug in the rule, to be fixed in the rule.
// It is not a reason to exempt a file, which is why there is no escape hatch here.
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

const SOURCE = /\.(?:tsx?|mts|mjs|js|jsx)$/;
const files = tracked('apps', 'packages', 'scripts').filter((file) => SOURCE.test(file));

// Built at run time, so this file does not match its own search. The same reason the
// scanner builds its fixtures instead of exempting the file that holds them.
const DISABLE = `eslint-${'disable'}`;
const named = (plugin) => new RegExp(`${DISABLE}[\\w-]*[^\\n]*\\b${plugin}/`);
// A disable with no rule after it silences every rule on that line, ours included.
const BARE = new RegExp(`${DISABLE}(?:-next-line|-line)?\\s*(?:\\*/|$)`, 'm');

const read = (file) => readFileSync(join(ROOT, file), 'utf8');

test('no file disables one of our own rules inline', () => {
  const plugins = Object.keys(PLUGIN_SOURCES);
  assert.ok(plugins.length > 0, 'no plugins found to check');
  const found = [];
  for (const file of files) {
    const source = read(file);
    for (const plugin of plugins) {
      if (named(plugin).test(source)) found.push(`${file} disables ${plugin}/`);
    }
  }
  assert.deepEqual(found, [], `Fix the rule instead:\n${found.join('\n')}`);
});

test('no file carries a disable that names no rule', () => {
  const found = files.filter((file) => BARE.test(read(file)));
  assert.deepEqual(found, [], `Name the rule being disabled:\n${found.join('\n')}`);
});

// A guard that cannot fail is worse than none, so prove both searches on text that is
// built here and never written to disk.
test('both searches fire on the shapes they are meant to catch', () => {
  const plugin = Object.keys(PLUGIN_SOURCES)[0];
  assert.ok(named(plugin).test(`// ${DISABLE}-next-line ${plugin}/ui-language\n<p>Indexing</p>`));
  assert.ok(named(plugin).test(`/* ${DISABLE} ${plugin}/some-rule -- a reason */`));
  assert.ok(BARE.test(`// ${DISABLE}-next-line\nconst a = 1;`));
  assert.ok(BARE.test(`/* ${DISABLE} */`));
  assert.ok(!BARE.test(`// ${DISABLE}-next-line react-hooks/exhaustive-deps`));
  assert.ok(!named(plugin).test(`// ${DISABLE}-next-line @next/next/no-img-element`));
});
