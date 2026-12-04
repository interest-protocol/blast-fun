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
// Three more versions each read the source in a different way and each disagreed with
// ESLint somewhere. The directives come from ESLint itself now; `eslint/directives.mjs`
// has that whole history, and the reason it ends there.
import { ESLint, Linter } from 'eslint';

import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { mentions, ruleControls, SOURCE } from './eslint/directives.mjs';
import { git } from './eslint/git-env.mjs';
import { PLUGIN_SOURCES } from './eslint/non-web.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// Through the sanitized helper: with `GIT_DIR` set, a raw `git ls-files` lists THAT
// repository and the `cwd` here is ignored, so this scan would read another tree and
// pass by finding nothing. `eslint/git-env.mjs` says why in full.
const tracked = (...paths) =>
  git(['ls-files', ...paths], { cwd: ROOT })
    .split('\n')
    .filter(Boolean);

// The whole tree, not the three application roots: a configuration change that enables
// one of our rules somewhere else — `eslint.config.mjs` and `vendor/` are tracked and
// linted too — would otherwise be neither scanned nor reported as unscanned.
const everything = tracked();
const files = everything.filter((file) => SOURCE.test(file));
const absolute = (file) => join(ROOT, file);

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
async function inOurScope(list = files) {
  const eslint = new ESLint({ cwd: ROOT });
  const scope = [];
  for (const file of list) {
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

/** What one tracked file does to rules inline, by its repository-relative path. */
const controlsIn = (file) => ruleControls(absolute(file), read(file));

/** A snippet, as if it were a file of that name. Used only by the shape tests below. */
const controlsOf = (source, file = 'apps/web/src/components/Probe.tsx') =>
  ruleControls(absolute(file), source);

test('no file switches off one of our own rules inline', async () => {
  const plugins = Object.keys(PLUGIN_SOURCES);
  assert.ok(plugins.length > 0, 'no plugins found to check');
  const found = [];
  for (const file of files) {
    const { named } = await controlsIn(file);
    for (const text of named) {
      const plugin = plugins.find((name) => mentions(text, name));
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
    if ((await controlsIn(file)).blanket) {
      found.push(`${file} disables every rule, ours included`);
    }
  }
  assert.deepEqual(found, [], `Name the rule being disabled:\n${found.join('\n')}`);
});

// Both searches above pass on an empty list, so the list must be real — and ESLint must
// actually be reading these files, not declining them for want of a `files` pattern.
test('the scan reads the tree, so it cannot pass by reading nothing', async () => {
  assert.ok(files.length > 2000, `only ${files.length} files scanned`);
  // Asked of the whole tree, and not of `files`. `files` is already filtered by SOURCE,
  // so asking it which extensions it holds can only ever answer "the ones in
  // SOURCE_EXTENSIONS" — a tautology, which a review caught: setting SOURCE_EXTENSIONS to
  // `['ts', 'tsx']` left every `.mjs`, `.cjs`, `.js` and `.jsx` file unread and the
  // assertion still passed. The property that matters is not which extensions the list
  // holds; it is that the scan reads every file one of our rules RUNS on, which only the
  // real configuration knows. Dropping an extension our rules are enabled on now fails
  // here, and `SOURCE_EXTENSIONS` is where the fix goes.
  const unread = await inOurScope(everything.filter((file) => !SOURCE.test(file)));
  assert.deepEqual(unread, [],
    `our rules run on ${unread.join(', ')}, which this scan does not read. Add the`
    + ' extension to SOURCE_EXTENSIONS.');

  let seen = 0;
  for (const file of files) {
    const { blanket, named } = await controlsIn(file);
    if (blanket || named.length > 0) seen += 1;
  }
  assert.ok(seen > 20, `only ${seen} files carry any directive at all`);
});

test('every shape a review walked past an earlier version is caught', async () => {
  const plugin = Object.keys(PLUGIN_SOURCES)[0];
  const rule = `${plugin}/ui-language`;
  const ours = async (source, file) =>
    (await controlsOf(source, file)).named.some((text) => mentions(text, plugin));
  const bare = async (source, file) => (await controlsOf(source, file)).blanket;

  // Named, in every spelling. The quoted ones are the spelling ESLint's own "Configure
  // Rules" page uses for a plugin rule, and they walked past the version that read names.
  assert.ok(await ours(`/* eslint "${rule}": "off" */`));
  assert.ok(await ours(`/* eslint '${rule}': "off" */`));
  assert.ok(await ours(`/* eslint {"${rule}": "off"} */`));
  assert.ok(await ours(`// ${DISABLE}-next-line "${rule}" -- copy is fine here`));
  assert.ok(await ours(`/* eslint no-shadow: "error",\n   "${rule}": "off" */`));
  // A rule hidden behind an option string that itself contains `--`.
  assert.ok(await ours(`/* eslint no-restricted-syntax: ["error", {"message": "a--b"}], ${rule}: "off" */`));
  assert.ok(await ours(`// ${DISABLE}-next-line ${rule}\n<p>Indexing</p>`));
  assert.ok(await ours(`/* ${DISABLE} ${rule} -- a reason */`));
  assert.ok(await ours(`// ${DISABLE}-line ${rule}`));
  // A rule on the second line of a block comment.
  assert.ok(await ours(`/* ${DISABLE} sonarjs/cognitive-complexity,\n   ${rule} */`));
  // A config comment, which holds no "disable" at all.
  assert.ok(await ours(`/* eslint ${rule}: "off" */`));
  assert.ok(await ours(`/* eslint\n  ${rule}: ["off"] */`));
  // ESLint parses a config comment's body as JSON, so an escape in the rule NAME still
  // names the rule — and the comment's text then contains no `${plugin}/` at all. No
  // amount of reading the text catches this; ESLint hands over the decoded name.
  assert.ok(await ours(`/* eslint "${plugin}\\u002Fui-language": "off" */`),
    'an escaped slash in a rule name is still that rule');
  const escapedFirst = `\\u${plugin.codePointAt(0).toString(16).padStart(4, '0')}${plugin.slice(1)}`;
  assert.ok(await ours(`/* eslint "${escapedFirst}/ui-language": "off" */`),
    'an escaped letter in a rule name is still that rule');

  // Bare, including with the reason that defeated the first version.
  assert.ok(await bare(`// ${DISABLE}-next-line\nconst a = 1;`));
  assert.ok(await bare(`// ${DISABLE}-next-line -- copy is fine here`));
  assert.ok(await bare(`/* ${DISABLE} -- generated */`));
  assert.ok(await bare(`/* ${DISABLE} */`));
  // JavaScript ends a line on more than LF, so these are bare too.
  assert.ok(await bare(`// ${DISABLE}-next-line\u2028react-hooks/exhaustive-deps`));
  assert.ok(await bare(`// ${DISABLE}-next-line\rreact-hooks/exhaustive-deps`));
  // A quoted rule name is still a named rule, so this is NOT bare.
  assert.ok(!await bare(`// ${DISABLE}-next-line "react-hooks/exhaustive-deps"`));

  // And the shapes that must stay quiet: another plugin's rule, and no directive at all.
  assert.ok(!await ours(`// ${DISABLE}-next-line @next/next/no-img-element`));
  assert.ok(!await bare(`// ${DISABLE}-next-line react-hooks/exhaustive-deps`));
  assert.ok(!await bare(`// ${DISABLE}-next-line react-hooks/exhaustive-deps -- a reason`));
  assert.ok(!await ours('// a comment about eslint and our rules'));
  assert.ok(!await bare(`// eslint-env node`));
  assert.ok(!await bare(`/* eslint-enable */`));
  // A rule named only in a reason is not disabled by ESLint, so it is not reported here.
  assert.ok(!await ours(`/* ${DISABLE} no-shadow -- and ${rule} too one day */`),
    'ESLint cuts the rule list at the reason, and so must this');

  // Another plugin whose name ENDS with ours is not ours. Without the left edge on the
  // prefix test, every one of its rules would fail this check and block a pull request
  // that has nothing to do with us.
  assert.ok(!mentions(`x${plugin}/some-rule`, plugin), 'the prefix test has no left edge');
  assert.ok(!await ours(`// ${DISABLE}-next-line x${plugin}/some-rule`));
  // The plugin's name on its own names no rule of ours — there is no rule called
  // `blast-text`, so ESLint disables nothing, and neither does this report anything.
  assert.ok(!mentions(plugin, plugin), 'the prefix test does not require a rule after it');
  assert.ok(mentions(`${plugin}/some-rule`, plugin), 'and ours is still ours');
  assert.ok(mentions(`no-shadow, ${plugin}/some-rule`, plugin), 'second in a list');
});

// The ground truth, asked of ESLint itself rather than of anything this repository
// believes about ESLint. For each shape: run the REAL `eslint` over the text with the
// repository's own configuration, and see whether our rule still REPORTED. The guard has
// to give the same answer. Five of these shapes are ones it got wrong: ESLint runs a
// disable's rule list through `parseListConfig`, which splits on commas, strips a matching
// quote pair and drops empty names, so `, ` and `""` and `''` and `,,` all name no rule
// and disable everything. The guard asked `value.trim() === ''` and called each of those
// files clean.
//
// "Did the rule report" rather than "is it in `suppressedMessages`", because a config
// comment — `/* eslint our-rule: "off" */` — suppresses nothing: ESLint reports 0 and
// suppresses 0, so the narrower oracle could not see that shape at all, and the two
// config-comment rows below could not have been written.
//
// This runs through `lintText` with a path that does not exist, and writes nothing. It
// used to write a real `.tsx` file into `apps/web/src/components` nine times and remove
// it, while other test files glob that tree on disk and read what they find — a race that
// is rare, silent and nothing to do with what this test is about. A killed run also left
// the file behind, which `eslint .` then reported or, depending on the head last written,
// suppressed.
//
// This comment is all that holds that rule: a text scan for the write calls could not
// fail (nothing in the tree matches it, so its list is always empty), and the rule a
// parser could state — "the path came from `mkdtemp`" — is not a question about syntax.
// Every other test here already writes under `mkdtemp`, and this one writes nothing.
test('the guard agrees with ESLint about every disable ESLint honours', async () => {
  const path = absolute('apps/web/src/components/zz-agreement-probe.tsx');
  const eslint = new ESLint({ cwd: ROOT });
  const body = 'export const A = () => <p>Indexer checkpoint is behind</p>;\n';
  const reports = async (source) => {
    const [result] = await eslint.lintText(source, { filePath: path });
    return result.messages.map(({ ruleId }) => ruleId);
  };

  // WHICH of our rules the body provokes is discovered rather than assumed. A rule that
  // reports nothing here would make every comparison below vacuously equal — nothing
  // reported, nothing to catch — and that is the shape of a check that cannot fail.
  const plain = await reports(body);
  const rule = plain.find((id) => id && OURS.test(id));
  assert.ok(rule, `the probe body provokes none of our rules (${plain.join(', ')}), `
    + 'so there is nothing to switch off');
  const plugin = rule.slice(0, rule.indexOf('/'));
  const heads = [
    `/* ${DISABLE} , */`, `// ${DISABLE}-next-line ,`, `// ${DISABLE}-next-line ""`,
    `/* ${DISABLE} '' */`, `/* ${DISABLE} ,, */`, `/* ${DISABLE} */`,
    `/* ${DISABLE} ${rule} */`, `/* eslint ${rule}: "off" */`, `/* eslint ${rule}: 0 */`,
    `// ${DISABLE}-next-line no-console`, '// nothing at all',
  ];
  const disagreed = [];
  for (const head of heads) {
    const source = `${head}\n${body}`;
    const switchedOff = !(await reports(source)).includes(rule);
    const { blanket, named } = await ruleControls(path, source);
    const caught = blanket || named.some((text) => mentions(text, plugin));
    if (switchedOff !== caught) disagreed.push(`${head} — eslint ${switchedOff}, guard ${caught}`);
  }
  assert.deepEqual(disagreed, [],
    `the guard and ESLint disagree about these:\n  ${disagreed.join('\n  ')}`);
});

// Every version of this that read the source had a shape that read as a comment and was
// not one, or the reverse. The grammar is not the only input: the same text is a cast in
// a `.ts` file and an element in a `.tsx` one, so the file's own configuration decides.
// That is why nothing here reads the source.
test('a directive is whatever ESLint honours in that file, not what the text looks like', async () => {
  const plugin = Object.keys(PLUGIN_SOURCES)[0];
  const bare = async (source, file) => (await controlsOf(source, file)).blanket;
  const TS = 'apps/web/src/lib/zz-probe.ts';
  const TSX = 'apps/web/src/components/zz-probe.tsx';

  // The one that made importing the parser wrong. To ESLint this `.ts` file holds a cast
  // and a real blanket disable; read as TSX it is a JSX element whose comment is text.
  const cast = `type T = unknown;\ndeclare const b: T;\nexport const a = <T> /* ${DISABLE} */ b </T>/g;\n`;
  assert.ok(await bare(cast, TS), 'a cast in a .ts file must not hide a blanket disable');
  assert.ok(!await bare(cast, TSX), 'the same text in a .tsx file is an element, not a comment');

  // A generic arrow does not parse as TSX at all, and 16 tracked `.ts` files hold one.
  // Under the right config it is ordinary code.
  const generic = 'const checked = <T>(run: () => T): T => run();\n// see the eslint docs\n';
  assert.deepEqual(await controlsOf(generic, TS), { blanket: false, named: [] });

  // The shapes the hand-written scanner got wrong, every one failing open.
  assert.ok(await bare(`const t = \`a \${/[{]/.test(x) ? 1 : 2}\`;\n/* ${DISABLE} */`, TS));
  assert.ok(await bare(`function f() { return /}"/; }\n/* ${DISABLE} */`, TS));
  assert.ok(await bare(`const a = <p>ratio 1/*2</p>;\n/* ${DISABLE} */\nconst b = 1;`, TSX));
  assert.ok(await bare(`const a = <p>at https://x.com/a</p>; /* ${DISABLE} */`, TSX));

  // The shapes the regexes got wrong: a string that opens a comment that is not one.
  assert.ok(await bare(`const note = "/* ${DISABLE} x";\n/* ${DISABLE} */\nconst y = 1;`, TS),
    'a string above a real blanket disable must not swallow it');
  assert.ok(await bare(`const t = \`a \${x["/*"]} b\`;\n/* ${DISABLE} */`, TS));
  assert.ok(await bare(`const q = a / b; /* ${DISABLE} */`, TS));
  assert.ok(await bare('const t = `a ${/* ' + DISABLE + ' */ y} b`;', TS));

  // ...and the mirror image, which only ever failed closed.
  assert.ok(!await bare(`const s = "/* ${DISABLE} */";`, TS));
  assert.ok(!await bare(`const s = '// ${DISABLE}-next-line';`, TS));
  assert.ok(!await bare('const t = `a ${x["/* ' + DISABLE + ' */"]} b`;', TS));

  // A byte-order mark is not part of the text ESLint reads, so a file that opens with one
  // is a file read normally and not a file that could not be read.
  assert.ok(await bare(`\uFEFF/* ${DISABLE} */\nexport const a = 1;\n`, TS),
    'a byte-order mark hid a blanket disable behind "ESLint did not read this file"');

  // A regex literal is not a comment, and the directive beside it is still read.
  const beside = `const r = /\\/\\*/; // ${DISABLE}-next-line ${plugin}/ui-language`;
  assert.ok((await controlsOf(beside, TS)).named.some((text) => mentions(text, plugin)));
});

// A file ESLint cannot read is not a file to pass over quietly: it must say which file and
// why. A check nobody can act on is a check somebody switches off.
test('a file ESLint has no configuration for reads as clean, and says so quickly', async () => {
  // ESLint resolves no configuration at all for an ignored file, and runs no rule on it,
  // so it cannot be hiding one of our findings. Reading `languageOptions` off nothing
  // instead threw a TypeError that named no file, which is a much worse way to find out.
  const inside = await controlsOf(
    `// ${DISABLE}-next-line no-console\nexport const a = 1;\n`, 'apps/web/src/lib/zz-probe.ts');
  assert.deepEqual(inside.named, ['no-console'], 'a file inside the tree reads normally');
  assert.deepEqual(
    await ruleControls('/zz-outside-the-repository/probe.ts', `/* ${DISABLE} */\nconst b = 2;\n`),
    { blanket: false, named: [] },
    'a path with no configuration is not an error, and not a directive either');
});

test('the scan gives the same answer from any directory', () => {
  // Both of these take their base path from `cwd`, and they disagree about it by default:
  // `new ESLint()` walks up to find the configuration file, while `new Linter()` matches
  // `files` against `process.cwd()`. Run from `apps/web`, every absolute path handed in
  // sat outside the Linter's base path and every file was declined — so this can only be
  // pinned from another directory, which is why it runs in a child process.
  const module = pathToFileURL(join(ROOT, 'scripts/eslint/directives.mjs')).href;
  // Under `packages`, deliberately: the child runs from `apps/web`, and a path under
  // the child's own directory would stay inside a wrongly-based Linter's reach and prove
  // nothing. This one is outside it unless the base path is the repository root.
  const probe = join(ROOT, 'packages/core/src/lib/zz-probe.ts');
  const script = `import { ruleControls } from ${JSON.stringify(module)};
const blanket = '/* ' + 'eslint-disable' + ' */\\nexport const b = 2;\\n';
console.log(JSON.stringify(await ruleControls(${JSON.stringify(probe)}, blanket)));`;
  // Two directories, because each pins a different base path. From `apps/web` the Linter
  // declines the file. From outside the repository the ESLint instance finds no
  // configuration file at all, so every file would read as clean — and if a parent
  // directory ever gains an `eslint.config`, it would find THAT one instead, which is the
  // same failure wearing a config.
  for (const cwd of [join(ROOT, 'apps/web'), tmpdir()]) {
    const out = execFileSync(process.execPath, ['--input-type=module', '--eval', script],
      { cwd, encoding: 'utf8' });
    assert.deepEqual(JSON.parse(out), { blanket: true, named: [''] },
      `a blanket disable has to be seen from ${cwd} too`);
  }
});

// Both throws in the guard are there for the day the two ESLint instances disagree about
// which file is being read. Neither can be reached while they agree, so both are reached
// here through the seam instead — a deleted throw has to fail a test, not wait for the
// disagreement it was written for.
// The guard reads a disable's rule list with the parser the linter reads it with. They
// are one copy today, and this says so out loud: the root pins `@eslint/plugin-kit`
// exactly while ESLint asks for a range, so an ESLint upgrade could give the linter a
// second copy and leave the guard reading the list by older rules than the linter does.
test('the rule-list parser is the one the linter itself uses', () => {
  const here = createRequire(import.meta.url);
  const fromEslint = createRequire(here.resolve('eslint'));
  assert.equal(here.resolve('@eslint/plugin-kit'), fromEslint.resolve('@eslint/plugin-kit'),
    'the guard and ESLint have separate copies of @eslint/plugin-kit, so they can read a '
    + "disable's rule list differently. Match the version the installed eslint resolves.");
});

test('a mis-based linter is a loud failure, not a file read as another file', async () => {
  const engine = new Linter({ cwd: join(ROOT, 'apps/web') });
  const blanket = `/* ${DISABLE} */\nexport const b = 2;\n`;
  // Inside that base path the stub reads normally, so the throw below is about the PATH
  // and not about the stub being unusable.
  assert.deepEqual(
    await ruleControls(absolute('apps/web/src/lib/zz-probe.ts'), blanket, { linter: engine }),
    { blanket: true, named: [''] });
  // Outside it `verify` declines the file and returns before clearing the last source
  // code, so `getSourceCode()` hands back the file above — the directives of one document
  // answered about another.
  const named = `// ${DISABLE}-next-line no-console\nexport const c = 3;\n`;
  await assert.rejects(
    () => ruleControls(absolute('packages/core/src/lib/zz-probe.ts'), named, { linter: engine }),
    /did not read .*packages\/core\/src\/lib\/zz-probe\.ts/);

  // And the case that says why this is asked by identity rather than by text: the SAME
  // text, where the stale answer is still the wrong answer. Read as `.tsx` the cast above
  // is an element and holds no directive; declined as `.ts` it would have come back with
  // that answer, while the truth for a `.ts` file is a blanket disable.
  const cast = `type T = unknown;\ndeclare const b: T;\nexport const a = <T> /* ${DISABLE} */ b </T>/g;\n`;
  assert.deepEqual(
    await ruleControls(absolute('apps/web/src/components/zz-probe.tsx'), cast, { linter: engine }),
    { blanket: false, named: [] }, 'as TSX the comment is element text');
  await assert.rejects(
    () => ruleControls(absolute('packages/core/src/lib/zz-probe.ts'), cast, { linter: engine }),
    /did not read .*packages\/core\/src\/lib\/zz-probe\.ts/,
    'the same text from another file is still another file');
});

test('a file linted through a processor is refused, not read raw', async () => {
  // No processor is configured for these extensions, so this one is stubbed. It pins the
  // branch, not ESLint's behaviour: a processor means the text ESLint checks is not the
  // text in the file, and reading the file would answer about the wrong document.
  const client = { calculateConfigForFile: async () => ({ processor: 'markdown/markdown' }) };
  await assert.rejects(
    () => ruleControls(absolute('apps/web/src/lib/zz-probe.ts'), `/* ${DISABLE} */\n`,
      { eslint: client }),
    /is linted through a processor/);
});

test('a file ESLint cannot read is named, and does not read as clean', async () => {
  const file = 'apps/web/src/lib/zz-probe.ts';
  await assert.rejects(
    () => controlsOf(`/* ${DISABLE}`, file),
    (error) => {
      assert.match(error.message, /zz-probe\.ts/, 'the file is not named');
      assert.match(error.message, /did not read/);
      return true;
    });
  // ...and a file it can read still goes through.
  assert.deepEqual(await controlsOf('const a = 1;', file), { blanket: false, named: [] });
});
