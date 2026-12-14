import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { gitEnv } from './git-env.mjs';
import { newIssues, themeProperties, themeFiles } from './ui-kit-rules.mjs';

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
const changed = new Set([
  ...files('diff', '--name-only', '--no-renames', '--diff-filter=AMT', '-z', base),
  ...files('ls-files', '--others', '--exclude-standard', '-z'),
]);
const existing = new Set(files('ls-tree', '-r', '--name-only', '-z', base));
const tokens = themeProperties(themeFiles.map(read));
let failures = 0;
for (const file of changed) {
  if (!/\.(css|[cm]?[jt]sx?)$/.test(file) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(file)) continue;
  const before = existing.has(file) ? git('show', base + ':' + file) : '';
  for (const { line, message, value } of newIssues(file, before, read(file), tokens)) {
    console.error(file + ':' + line + '  ' + message + '  ' + value);
    failures++;
  }
}
if (failures) process.exitCode = 1;
console.log('Blast UI kit against ' + base.slice(0, 10) + ' • ' + failures + ' new violations');
