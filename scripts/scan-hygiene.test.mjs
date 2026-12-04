import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { git } from './eslint/git-env.mjs';

// Two ways a scan can disturb or misread the checkout it is scanning, both found by a
// review of the scans in this directory, and both mechanical.
//
// Every guard in this directory asks Git what is tracked, and Git takes its repository
// from the environment before it takes it from `cwd`. `eslint/git-env.mjs` was written
// for that and five scans use it — and a review found a sixth, in this very set, still
// calling Git raw. That is how the hole stays open: not because nobody wrote the fix, but
// because the next scan does not have to use it.
//
// So the helper is the only place in this directory that names Git as a command, and that
// is checked rather than asked for in prose. A scan pointed at another checkout does not
// fail; it returns a shorter list, which is a check passing by reading the wrong tree.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = /\.(?:mjs|cjs|js|ts)$/;

// `git` as the command argument of a process call, in either quote.
const RUNS_GIT = /\(\s*(['"])git\1/;
const HELPER = 'scripts/eslint/git-env.mjs';

// Builds its environment from nothing — PATH, LC_ALL and the GIT_CONFIG pins, with no
// inheritance — so Git's location variables cannot reach it either. The assertions below
// hold the exception to that, so it cannot outlive the file or quietly start inheriting.
const OWN_ENVIRONMENT = ['scripts/export-public-snapshot.mjs'];

const scripts = git(['ls-files', 'scripts'], { cwd: ROOT })
  .split('\n')
  .filter((file) => SCRIPT.test(file));

test('only the helper runs git, so no scan here can be pointed at another checkout', () => {
  assert.ok(scripts.length > 10, `only ${scripts.length} scripts found: this scan read nothing`);
  const texts = new Map(scripts.map((file) => [file, readFileSync(join(ROOT, file), 'utf8')]));

  const raw = [...texts]
    .filter(([file]) => file !== HELPER)
    .filter(([file]) => !OWN_ENVIRONMENT.includes(file))
    .filter(([, text]) => RUNS_GIT.test(text))
    .map(([file]) => file);
  assert.deepEqual(raw, [],
    `script(s) running git directly: ${raw.join(', ')}. Import { git } from `
    + `'./eslint/git-env.mjs' and call that instead, so the scan reads this checkout `
    + 'whatever the environment says.');

  for (const file of OWN_ENVIRONMENT) {
    const text = texts.get(file);
    assert.ok(text, `${file} is excused here but is not a tracked script. Drop the entry.`);
    assert.match(text, RUNS_GIT, `${file} no longer runs git. Drop the entry.`);
    assert.doesNotMatch(text, /\.\.\.process\.env|env:\s*process\.env/,
      `${file} is excused because it builds its own environment, and it now inherits one. `
      + "Use './eslint/git-env.mjs'.");
  }
});

// The second way: a test that writes into the working tree. One here wrote a real `.tsx`
// file into `apps/web/src/components` and removed it, while other test files glob that
// tree on disk and read what they find — `node --test` runs them at the same time, so the
// read could land in the window and fail on a file that has nothing to do with it. A
// killed run left the file behind for `eslint .` to report, or to suppress. Temporary
// files belong in a temporary directory, which is what every other test here already does.
const WRITES = /\b(?:writeFile|writeFileSync|appendFileSync|mkdirSync|cpSync|renameSync)\(/;
const TEMPORARY = /mkdtemp/;

test('a test writes its fixtures to a temporary directory, not into the checkout', () => {
  const offenders = scripts
    .filter((file) => /\.test\./.test(file))
    .filter((file) => WRITES.test(readFileSync(join(ROOT, file), 'utf8')))
    .filter((file) => !TEMPORARY.test(readFileSync(join(ROOT, file), 'utf8')));
  assert.deepEqual(offenders, [],
    `test(s) writing files without a temporary directory: ${offenders.join(', ')}. `
    + 'Use mkdtemp: the suite runs these files at the same time, and a fixture inside the '
    + 'tree is read by whatever else is globbing it.');
});
