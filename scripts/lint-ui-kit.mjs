import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { gitEnv } from './git-env.mjs';
import { newIssues, themeProperties, themeFiles } from './ui-kit-rules.mjs';

import { catalogIssues } from './catalog-coverage.mjs';

const git = (...args) => execFileSync('git', args, { env: gitEnv, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
const files = (...args) => git(...args, '--', 'apps/web/src').split('\0').filter(Boolean);
const read = file => readFileSync(file, 'utf8');

// Contributor checks use the synthetic merge commit's first parent (fetch-depth 2).
// Locally include committed branch changes, staged edits and untracked pages.
function comparisonBase() {
  const ref = process.env.BLAST_UI_BASE || (process.env.GITHUB_ACTIONS === 'true' ? 'HEAD^1' : '');
  if (ref) return git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}').trim();
  const dev = git('branch', '--list', '--remote', 'origin/dev').trim();
  if (!dev) throw new Error('Missing origin/dev. Fetch origin/dev or set BLAST_UI_BASE to a base commit before running lint:ui.');
  return git('merge-base', 'HEAD', 'origin/dev').trim();
}

const base = comparisonBase();
// A release includes historical dev work. Check its merge-specific UI changes
// against the already tested dev tip. The kit rules still compare to main.
const catalogBase = process.env.BLAST_CATALOG_BASE || base;
const changed = new Set([
  ...(catalogBase === base ? [] : files('diff', '--name-only', '--no-renames', '--diff-filter=AMTD', '-z', catalogBase)),
  ...files('diff', '--name-only', '--no-renames', '--diff-filter=AMTD', '-z', base),
  ...files('ls-files', '--others', '--exclude-standard', '-z'),
]);
const existing = new Set(files('ls-tree', '-r', '--name-only', '-z', base));
const catalogExisting = catalogBase === base ? existing : new Set(files('ls-tree', '-r', '--name-only', '-z', catalogBase));
const tokens = themeProperties(themeFiles.map(read));
let failures = 0;
for (const file of changed) {
  if (!/\.(css|[cm]?[jt]sx?)$/.test(file) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(file)) continue;
  const before = existing.has(file) ? git('show', base + ':' + file) : '';
  const current = existsSync(file) ? read(file) : '';
  const catalogBefore = catalogBase === base ? before : catalogExisting.has(file) ? git('show', catalogBase + ':' + file) : '';
  for (const message of catalogIssues(file, catalogBefore, current, path => existsSync(path) ? read(path) : '')) {
    console.error(file + '  ' + message);
    failures++;
  }
  // Written from blast-ui.css by generate-site-theme-colors.mjs, whose --check keeps the two equal.
  if (!current || file === 'apps/web/src/lib/site-theme-colors.generated.ts') continue;
  for (const { line, message, value } of newIssues(file, before, current, tokens)) {
    console.error(file + ':' + line + '  ' + message + '  ' + value);
    failures++;
  }
}
if (failures) process.exitCode = 1;
console.log('Blast UI kit against ' + base.slice(0, 10) + ' • ' + failures + ' new violations');
