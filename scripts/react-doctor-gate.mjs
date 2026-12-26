// React complexity for a pull request, against its ledger. Run from the repository root:
//   node scripts/react-doctor-gate.mjs --base <commit>
//
// OURS. The Contributor gate's react-doctor step still blocks every rule on changed lines, except
// `no-high-complexity-react-function`, which apps/web/doctor.config.mjs takes off react-doctor's own CI
// failure check and this script judges instead. On changed lines, any edit inside a long-standing complex
// component failed, even a rename (#309). react-doctor's `--scope changed` counts findings per file and
// rule, and its README says fixing one function while adding another passes. So the ledger names each
// function with its three measures, and in every changed file the findings must equal the ledger exactly:
// a new complex function, a swap, or added control flow fails; a rename or an import does not; a
// simplification must lower the ledger. The ledger may not grow against the base either, except that a
// function renamed or moved with identical measures keeps its entry, and it may change only for files the
// pull request changes (where the scan proves a departed function is really gone). Accepted limit: a swap
// whose new function has exactly the three measures of the one removed reads as a rename; the ledger still
// never gains a function or a higher measure. When the ledger is empty, delete it with this script, its
// workflow step, and the config exclusion.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { git as ask } from './eslint/git-env.mjs';

// The workflow's react-doctor step runs the same version (a test pins it). A version or threshold change
// moves measures: regenerate the ledger from a full scan in the same pull request.
export const REACT_DOCTOR = 'react-doctor@0.9.17';
export const COMPLEXITY_RULE_KEY = 'react-doctor/no-high-complexity-react-function';
export const LEDGER_PATH = 'scripts/react-doctor-complexity-legacy.json';
export const WEB = 'apps/web';
// What react-doctor lints (its SOURCE_FILE_PATTERN, less generated bundles and directories).
const LINTED = /\.(?:astro|tsx?|jsx?|mts|mjs|[hH][tT][mM][lL])$/;
const GENERATED = /\.(iife|umd|global|min)\.m?js$|(?:^|\/)__generated__\//i;
const MEASURES = /^`([^`]+)` has cyclomatic complexity (\d+), cognitive complexity (\d+), and maximum nesting depth (\d+),/;

/** A files-scope report the gate can trust: its schema, no error, and exactly apps/web scanned, complete, when React source changed. */
export function checkReport(report, sourceChanged) {
  const problems = [];
  if (report.schemaVersion !== 3) problems.push(`schema version ${report.schemaVersion}, expected 3`);
  if (report.mode !== 'diff') problems.push(`mode ${report.mode}, expected diff`);
  if (report.error) problems.push(`scan error: ${JSON.stringify(report.error)}`);
  if (!Array.isArray(report.diagnostics)) problems.push('no diagnostics list');
  if (!Array.isArray(report.projects)) problems.push('no projects list');
  else if (sourceChanged && report.projects.length !== 1) problems.push(`${report.projects.length} projects scanned, expected apps/web alone`);
  for (const project of report.projects ?? []) {
    if (!project.directory?.endsWith(`/${WEB}`)) problems.push(`unexpected project ${project.directory}`);
    if (project.complete !== true) problems.push(`${project.directory}: scan incomplete`);
    if (project.skippedChecks?.length) problems.push(`${project.directory}: skipped ${project.skippedChecks.join(', ')}`);
  }
  if (problems.length) throw new Error(`react-doctor report cannot be used: ${problems.join('; ')}`);
}

/** Complexity findings that react-doctor's CI failure check would judge: not in a test or story file, not design-tagged. */
const judged = (diagnostic) =>
  `${diagnostic.plugin}/${diagnostic.rule}` === COMPLEXITY_RULE_KEY
  && diagnostic.fileContext === undefined
  && !(diagnostic.tags ?? []).includes('design');

/** One complexity finding as `[function, measures]`; a message it cannot read fails rather than counting as none. */
export function complexityOf(diagnostic) {
  const match = MEASURES.exec(diagnostic.message);
  if (!match) throw new Error(`cannot read the complexity finding at ${diagnostic.filePath}:${diagnostic.line}: ${diagnostic.message}`);
  const [, name, cyclomatic, cognitive, nesting] = match;
  return [name, { cyclomatic: Number(cyclomatic), cognitive: Number(cognitive), nesting: Number(nesting) }];
}

/** Judged complexity findings by file, then function, in ledger shape. */
export function complexityByFile(report) {
  const found = {};
  for (const diagnostic of report.diagnostics.filter(judged)) {
    const [name, measures] = complexityOf(diagnostic);
    const file = (found[diagnostic.filePath] ??= {});
    if (file[name]) throw new Error(`${diagnostic.filePath} has two complex functions named ${name}: the ledger cannot tell them apart`);
    file[name] = measures;
  }
  return found;
}

/** Every path whose findings differ from its ledger entry; an absent entry or finding means none. */
export function ledgerMismatches(ledger, found, paths) {
  return [...paths].sort().flatMap((path) => {
    const expected = ledger[path] ?? {};
    const actual = found[path] ?? {};
    if (isDeepStrictEqual(expected, actual)) return [];
    return [`${WEB}/${path}: complexity findings ${JSON.stringify(actual)}, ledger ${JSON.stringify(expected)}`];
  });
}

/** Measures of `now` above `old`, as growth lines. */
function higher(label, old, now) {
  return Object.entries(now).filter(([measure, value]) => !(value <= old[measure])).map(([measure, value]) => `${label} ${measure}: ${old[measure]} -> ${value}`);
}

/** Takes one departed function with exactly these measures out of `departed`; true if there was one. */
function claimMove(departed, measures) {
  const index = departed.findIndex((candidate) => isDeepStrictEqual(candidate, measures));
  if (index >= 0) departed.splice(index, 1);
  return index >= 0;
}

/**
 * Ledger functions that are new against the base, or measure higher. `renames` maps base paths to new
 * ones; a new name whose measures equal a function that left the ledger is that function renamed or moved.
 */
export function ledgerGrowth(before, after, renames = new Map()) {
  const base = {};
  for (const [path, functions] of Object.entries(before)) base[renames.get(path) ?? path] = functions;
  const departed = Object.entries(base).flatMap(([path, functions]) =>
    Object.entries(functions).filter(([name]) => !after[path]?.[name]).map(([, measures]) => measures));
  return Object.entries(after).flatMap(([path, functions]) => Object.entries(functions).flatMap(([name, measures]) => {
    const old = base[path]?.[name];
    if (old) return higher(`${path} ${name}`, old, measures);
    return claimMove(departed, measures) ? [] : [`${path} ${name}: new`];
  }));
}

/** Ledger files whose entry differs from the base although the pull request does not change them (a rename lists both paths). */
export function ledgerEditsOutsideChanges(before, after, paths) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()
    .filter((path) => !paths.has(path) && !isDeepStrictEqual(before[path] ?? {}, after[path] ?? {}))
    .map((path) => `${path}: its entry changed, but the pull request does not change the file`);
}

/** The output of a `--name-status -M -z` diff: every path on either side, the renames, and whether React source still exists after it. */
export function parseNameStatus(text) {
  const paths = new Set();
  const renames = new Map();
  let sourceChanged = false;
  const fields = text.split('\0').values();
  for (const status of fields) {
    if (!status) continue; // after the last separator
    const first = fields.next().value;
    // A rename or a copy lists both paths.
    const second = /^[RC]/.test(status) ? fields.next().value : undefined;
    paths.add(first);
    if (second) paths.add(second);
    if (status.startsWith('R')) renames.set(first, second);
    const current = second ?? first;
    if (!status.startsWith('D') && LINTED.test(current) && !GENERATED.test(current)) sourceChanged = true;
  }
  return { paths, renames, sourceChanged };
}

const git = (args, cwd = process.cwd()) => ask(args, { cwd, maxBuffer: 64 * 1024 * 1024 });

/** The ledger on the base, or null before this file existed there (every pull request to main until this reaches it). */
function baseLedger(base) {
  const listed = git(['ls-tree', '--name-only', '-z', base, '--', LEDGER_PATH]);
  return listed ? JSON.parse(git(['cat-file', 'blob', `${base}:${LEDGER_PATH}`])) : null;
}

function main() {
  const { values } = parseArgs({ options: { base: { type: 'string' } } });
  if (!values.base) throw new Error('--base <commit> is required');
  // react-doctor compares from the merge base; on a pull request's merge commit that is the base itself.
  const base = git(['merge-base', `${values.base}^{commit}`, 'HEAD']).trim();
  const ledger = JSON.parse(readFileSync(LEDGER_PATH, 'utf8'));
  const { paths, renames, sourceChanged } = parseNameStatus(git(['diff', '--name-status', '-M', '-z', '--relative', base, 'HEAD'], WEB));
  const directory = mkdtempSync(join(tmpdir(), 'react-doctor-gate-'));
  let report;
  try {
    const out = join(directory, 'files.json');
    execFileSync('npx', ['--yes', REACT_DOCTOR, '.', '--yes', '--json', '--json-out', out, '--scope', 'files', '--base', base,
      '--no-parallel', '--blocking', 'none', '--no-supply-chain', '--no-telemetry'], { cwd: WEB, stdio: ['ignore', 'ignore', 'inherit'] });
    report = JSON.parse(readFileSync(out, 'utf8'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  checkReport(report, sourceChanged);
  const failures = ledgerMismatches(ledger, complexityByFile(report), paths).map((mismatch) =>
    `${mismatch}. Simplify the new code (extract a component or hook). If it got simpler, or a function was renamed or moved unchanged, set the entry to the findings.`);
  const before = baseLedger(base);
  if (before) {
    for (const edit of ledgerEditsOutsideChanges(before, ledger, paths)) failures.push(`${LEDGER_PATH}: ${edit}`);
    for (const growth of ledgerGrowth(before, ledger, renames)) failures.push(`${LEDGER_PATH} grew: ${growth}`);
  }
  if (failures.length) {
    console.error(`React complexity: ${failures.length} blocking\n${failures.map((failure) => `  ${failure}`).join('\n')}`);
    process.exit(1);
  }
  console.log(`React complexity: matches ${LEDGER_PATH}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
