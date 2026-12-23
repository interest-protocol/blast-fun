import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import config from '../apps/web/doctor.config.mjs';
import {
  checkReport,
  complexityByFile,
  complexityOf,
  COMPLEXITY_RULE_KEY,
  ledgerEditsOutsideChanges,
  ledgerGrowth,
  ledgerMismatches,
  parseNameStatus,
  REACT_DOCTOR,
} from './react-doctor-gate.mjs';

const ledger = JSON.parse(readFileSync(new URL('./react-doctor-complexity-legacy.json', import.meta.url), 'utf8'));

const complex = (filePath, name, cyclomatic, cognitive = cyclomatic, nesting = 2) => ({
  filePath,
  plugin: 'react-doctor',
  rule: 'no-high-complexity-react-function',
  severity: 'warning',
  line: 1,
  message: `\`${name}\` has cyclomatic complexity ${cyclomatic}, cognitive complexity ${cognitive}, and maximum nesting depth ${nesting}, so its React logic is hard to understand and change. Extract independent branches into components or hooks.`,
});
const report = (diagnostics, overrides = {}) => ({
  schemaVersion: 3,
  mode: 'diff',
  error: null,
  diagnostics,
  projects: [{ directory: '/repo/apps/web', complete: true, skippedChecks: [] }],
  ...overrides,
});
const measures = (cyclomatic, cognitive = cyclomatic, nesting = 2) => ({ cyclomatic, cognitive, nesting });
const LEDGER = { 'a.tsx': { Board: measures(20), Row: measures(16) } };
const mismatches = (diagnostics, paths = ['a.tsx']) => ledgerMismatches(LEDGER, complexityByFile(report(diagnostics)), paths);

test('the ledger is sorted and every entry is a function with its three measures', () => {
  const files = Object.keys(ledger);
  assert.deepEqual(files, [...files].sort(), 'keep react-doctor-complexity-legacy.json sorted');
  for (const [file, functions] of Object.entries(ledger)) {
    assert.match(file, /^src\/.+\.(tsx|ts|jsx|js)$/, `${file} is a path under apps/web, as react-doctor reports it`);
    assert.ok(Object.keys(functions).length > 0, `${file} has no functions: delete the entry`);
    for (const [name, value] of Object.entries(functions)) {
      assert.deepEqual(Object.keys(value).sort(), ['cognitive', 'cyclomatic', 'nesting'], `${file} ${name}`);
      assert.ok(Object.values(value).every(Number.isInteger), `${file} ${name}`);
    }
  }
});

test('a changed ledgered file passes only with exactly its ledger', () => {
  assert.deepEqual(mismatches([complex('a.tsx', 'Board', 20), complex('a.tsx', 'Row', 16)]), [], 'a rename or an import changes no measure');
  assert.equal(mismatches([complex('a.tsx', 'Board', 20), complex('a.tsx', 'Row', 16), complex('a.tsx', 'Panel', 15)]).length, 1, 'a new complex function');
  assert.equal(mismatches([complex('a.tsx', 'Board', 20), complex('a.tsx', 'Panel', 16)]).length, 1, 'a swap: Row fixed, Panel added, same count');
  assert.equal(mismatches([complex('a.tsx', 'Board', 21), complex('a.tsx', 'Row', 16)]).length, 1, 'one more branch in a ledgered function');
  assert.equal(mismatches([complex('a.tsx', 'Board', 20, 20, 3), complex('a.tsx', 'Row', 16)]).length, 1, 'deeper nesting alone');
  assert.equal(mismatches([complex('a.tsx', 'Board', 19), complex('a.tsx', 'Row', 16)]).length, 1, 'a simplification lowers the ledger');
  assert.equal(mismatches([]).length, 1, 'a deleted or fully simplified file leaves the ledger');
});

test('a changed file outside the ledger may have no complex function, and an unchanged file is not judged', () => {
  assert.deepEqual(mismatches([complex('b.tsx', 'Fresh', 15)], ['c.tsx']), []);
  assert.equal(mismatches([complex('b.tsx', 'Fresh', 15)], ['b.tsx']).length, 1);
});

test('the ledger never grows against the base, following renames', () => {
  assert.deepEqual(ledgerGrowth(LEDGER, LEDGER), []);
  assert.deepEqual(ledgerGrowth(LEDGER, { 'a.tsx': { Board: measures(19) } }), [], 'shrinking is the point');
  assert.deepEqual(ledgerGrowth(LEDGER, { 'a.tsx': { ...LEDGER['a.tsx'], Panel: measures(15) } }), ['a.tsx Panel: new']);
  assert.deepEqual(ledgerGrowth(LEDGER, { 'a.tsx': { ...LEDGER['a.tsx'], Board: measures(20, 21) } }), ['a.tsx Board cognitive: 20 -> 21']);
  assert.deepEqual(ledgerGrowth(LEDGER, { 'b.tsx': LEDGER['a.tsx'] }), [], 'a file moved unchanged, even below git\'s rename similarity');
  assert.deepEqual(ledgerGrowth(LEDGER, { 'b.tsx': { ...LEDGER['a.tsx'], Panel: measures(15) } }), ['b.tsx Panel: new']);
  assert.deepEqual(ledgerGrowth(LEDGER, { 'b.tsx': LEDGER['a.tsx'] }, new Map([['a.tsx', 'b.tsx']])), [], 'a moved file keeps its entry');
  assert.deepEqual(ledgerGrowth(LEDGER, { 'a.tsx': { Board: measures(20), Rows: measures(16) } }), [], 'a renamed function, measures unchanged');
  assert.deepEqual(ledgerGrowth(LEDGER, { 'a.tsx': { Board: measures(20) }, 'b.tsx': { Row: measures(16) } }), [], 'a function moved to another file unchanged');
  assert.deepEqual(ledgerGrowth(LEDGER, { 'a.tsx': { Board: measures(20), Rows: measures(17) } }), ['a.tsx Rows: new'], 'a rename with one more branch is growth');
  assert.deepEqual(ledgerGrowth(LEDGER, { 'a.tsx': { ...LEDGER['a.tsx'], Copy: measures(16) } }), ['a.tsx Copy: new'], 'a copy is not a move: Row is still there');
  assert.deepEqual(ledgerGrowth(LEDGER, { 'a.tsx': { Board: measures(20) }, 'b.tsx': { Row: measures(16) }, 'c.tsx': { Twin: measures(16) } }), ['c.tsx Twin: new'], 'one departed function covers one move, not two');
  assert.deepEqual(ledgerGrowth(LEDGER, { 'b.tsx': { Board: measures(19), Row: measures(16) } }, new Map([['a.tsx', 'b.tsx']])), [], 'a renamed file whose function got simpler');
  assert.deepEqual(ledgerGrowth(LEDGER, { 'b.tsx': { Board: measures(19), Row: measures(16) } }), ['b.tsx Board: new'], 'without the rename, the simpler function looks new');
});

test('react-doctor leaves complexity, and only complexity, to this ledger, on the same version', () => {
  assert.deepEqual(config.surfaces, { ciFailure: { excludeRules: [COMPLEXITY_RULE_KEY] } });
  const workflow = readFileSync(new URL('../.github/workflows/contributor.yml', import.meta.url), 'utf8');
  const runner = readFileSync(new URL('./contributor-checks.sh', import.meta.url), 'utf8');
  const scripts = readFileSync(new URL('../apps/web/package.json', import.meta.url), 'utf8');
  assert.deepEqual([...new Set(`${runner}${scripts}`.match(/react-doctor@[\d.]+/g))], [REACT_DOCTOR]);
  assert.match(workflow, /base=\$\(git rev-parse HEAD\^1\)/);
  assert.match(workflow, /export CONTRIBUTOR_BASE="\$base"/);
  assert.match(runner, /node scripts\/react-doctor-gate\.mjs --base "\$base"/);
});

test('the ledger changes only for files the pull request changes', () => {
  const after = { 'a.tsx': { Board: measures(20) } };
  assert.deepEqual(ledgerEditsOutsideChanges(LEDGER, after, new Set(['a.tsx'])), []);
  assert.deepEqual(ledgerEditsOutsideChanges(LEDGER, after, new Set(['b.tsx'])), ['a.tsx: its entry changed, but the pull request does not change the file'],
    'an untouched file\'s entry cannot be spent on a new function elsewhere');
  assert.deepEqual(ledgerEditsOutsideChanges(LEDGER, { ...LEDGER, 'c.tsx': { New: measures(15) } }, new Set(['a.tsx'])), ['c.tsx: its entry changed, but the pull request does not change the file']);
  assert.deepEqual(ledgerEditsOutsideChanges(LEDGER, LEDGER, new Set()), []);
  assert.deepEqual(ledgerEditsOutsideChanges(LEDGER, { 'b.tsx': LEDGER['a.tsx'] }, new Set(['a.tsx', 'b.tsx'])), [], 'a renamed file: git lists both paths');
});

test('only complexity that react-doctor\'s CI check would judge reaches the ledger', () => {
  const found = complexityByFile(report([
    complex('a.tsx', 'Board', 20),
    { ...complex('a.test.tsx', 'Spec', 20), fileContext: 'test' },
    { ...complex('a.stories.tsx', 'Story', 20), fileContext: 'story' },
    { ...complex('b.tsx', 'Styled', 20), tags: ['design'] },
    { ...complex('c.tsx', 'Other', 20), plugin: 'other-plugin' },
    { ...complex('a.tsx', 'Row', 16), tags: ['react-jsx-only', 'test-noise'] },
  ]));
  assert.deepEqual(found, { 'a.tsx': { Board: measures(20), Row: measures(16) } });
});

test('a report it cannot trust fails instead of passing as clean', () => {
  const project = (overrides = {}) => ({ directory: '/repo/apps/web', complete: true, skippedChecks: [], ...overrides });
  assert.doesNotThrow(() => checkReport(report([]), true));
  assert.doesNotThrow(() => checkReport(report([], { projects: [] }), false), 'nothing to scan when no React source remains changed');
  assert.throws(() => checkReport(report([], { projects: [] }), true), /0 projects scanned/);
  assert.throws(() => checkReport(report([], { projects: [project(), project({ directory: '/repo/apps/web/loadtest' })] }), true), /2 projects/);
  assert.throws(() => checkReport(report([], { projects: [project({ directory: '/repo/apps/web/loadtest' })] }), true), /unexpected project/);
  assert.throws(() => checkReport(report([], { schemaVersion: 4 }), true), /schema version 4/);
  assert.throws(() => checkReport(report([], { mode: 'full' }), true), /mode full, expected diff/);
  assert.throws(() => checkReport(report([], { error: { message: 'lint crashed' } }), true), /scan error/);
  assert.throws(() => checkReport(report([], { diagnostics: undefined }), true), /no diagnostics list/);
  assert.throws(() => checkReport(report([], { projects: [project({ complete: false })] }), true), /incomplete/);
  assert.throws(() => checkReport(report([], { projects: [project({ skippedChecks: ['lint'] })] }), true), /skipped lint/);
});

test('a complexity message it cannot read, or two functions of one name, fail rather than count as none', () => {
  assert.deepEqual(complexityOf(complex('a.tsx', 'Board', 20, 21, 3)), ['Board', measures(20, 21, 3)]);
  assert.throws(() => complexityOf({ ...complex('a.tsx', 'Board', 20), message: 'Board is too complex (20).' }), /cannot read/);
  assert.throws(() => complexityByFile(report([complex('a.tsx', 'Row', 16), complex('a.tsx', 'Row', 15)])), /two complex functions named Row/);
});

test('name-status keeps both sides of a rename and knows when React source remains', () => {
  const { paths, renames, sourceChanged } = parseNameStatus('M\tsrc/a.tsx\nR087\tsrc/old.tsx\tsrc/new.tsx\nD\tsrc/gone.tsx\n');
  assert.deepEqual([...paths].sort(), ['src/a.tsx', 'src/gone.tsx', 'src/new.tsx', 'src/old.tsx']);
  assert.deepEqual([...renames], [['src/old.tsx', 'src/new.tsx']]);
  assert.equal(sourceChanged, true);
  assert.equal(parseNameStatus('D\tsrc/gone.tsx\n').sourceChanged, false, 'a deletion leaves nothing to scan');
  assert.equal(parseNameStatus('M\tsrc/a.module.css\nM\tpublic/x.min.js\nA\tsrc/__generated__/y.ts\n').sourceChanged, false, 'react-doctor lints none of these');
  assert.equal(parseNameStatus('R100\tsrc/a.tsx\tsrc/b.tsx\n').sourceChanged, true);
  assert.equal(parseNameStatus('M\tsrc/Index.HTML\n').sourceChanged, true, 'html in any case, as react-doctor lints it');
  assert.equal(parseNameStatus('M\tsrc/Foo.TSX\n').sourceChanged, false, 'react-doctor does not lint an upper-case TSX');
});
