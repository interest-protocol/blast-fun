import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { git, trackedFiles } from './eslint/git-env.mjs';

// A document that names a file that is gone teaches the next agent something false, and
// it reads exactly as confidently as one that is true. So every repository path a tracked
// document names, as a relative link or as inline code, must exist.
//
// What counts as a path:
// - a relative link destination, resolved from the document's folder;
// - inline code that looks like one: no spaces, a `/`, and it starts with a top-level
//   folder of this repository (`apps/web/src/proxy.ts`). Inline code that starts lower
//   down (`components/trade/outcomes.ts`) passes when some tracked path ends with it,
//   because prose often names a path from the workspace it is talking about.
//   Outside docs/ only whole repository paths and links are checked: a README or skill
//   also names storage keys and build outputs (`daily/`, `build/app-env.json`).
// Fenced code blocks are examples and commands, so they are not read. A line that names a
// sibling repository (blast-infra, the contracts repository, ...) talks about that
// repository's files, so its paths are not checked here. A path Git ignores is generated or
// installed (`node_modules/...`, a load test's `.data/`), so it is allowed to be absent.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const tracked = trackedFiles(ROOT);
const files = new Set(tracked);
const folders = new Set();
for (const file of tracked) {
  const parts = file.split('/');
  for (let end = 1; end < parts.length; end += 1) folders.add(parts.slice(0, end).join('/'));
}
const TOP = new Set([...folders].filter((folder) => !folder.includes('/')));
// The docs folder, and every instruction file, README and skill, which agents read first.
const docs = tracked.filter((file) => file.endsWith('.md') && !file.startsWith('vendor/')
  && (file.startsWith('docs/') || /(^|\/)(AGENTS|CLAUDE|README|SKILL)\.md$/.test(file)));

// Repositories beside this one. A path on a line that names one of them is theirs.
const SIBLING = /\b(blast-v2|blast-infra|blast-v2-contracts|blast-v2-sdk|blast-v2-dex|blast-v2-docs|blast-mobile-app|blast-mobile-server|admin-acl|blast-skills|contracts repository|contracts `|DefiLlama-Adapters)\b/;

const exists = (path) => files.has(path) || folders.has(path);
const endsWithTracked = (tail) =>
  tracked.some((file) => file.endsWith(`/${tail}`) || file === tail)
  || [...folders].some((folder) => folder.endsWith(`/${tail}`));

/** Inline code that reads as a repository path, or null. */
export function codePath(value) {
  let text = value.trim().replace(/#.*$/, '').replace(/[.,:;]+$/, '').replace(/:\d+(-\d+)?$/, '');
  // `./apps/x` names the same file as `apps/x` when the next part is a top-level folder.
  if (text.startsWith('./') && TOP.has(text.slice(2).split('/')[0])) text = text.slice(2);
  const first = text.split('/')[0];
  // A top-level folder may itself start with a dot (`.github/`, `.claude/`).
  if (text.includes('/') && TOP.has(first) && !/\s|[*{}<>|=$`'"]/.test(text)) {
    return { path: text.replace(/\/$/, ''), anchored: true };
  }
  if (!text.includes('/') || /\s|:\/\/|^[/@~.$<]|[*{}<>|=$`'"]|\.\.\./.test(text)) return null;
  // A lower-down path must look like a file or a folder name, not `a/b` prose such as
  // `buy/sell` or a MIME type.
  if (!/\.[a-z0-9]{1,5}$/i.test(text) && !text.endsWith('/')) return null;
  return { path: text.replace(/\/$/, ''), anchored: false };
}

/** Every path one document names, with the line it is on. */
export function namedPaths(markdown, file) {
  const lines = markdown.split(/\r?\n/);
  const found = [];
  function visit(node) {
    const line = node.position?.start.line ?? 0;
    const onSiblingLine = SIBLING.test(lines[line - 1] ?? '');
    if (node.type === 'link' || node.type === 'image' || node.type === 'definition') {
      const link = node.url.split('#')[0].trim();
      if (link && !/^[a-z][a-z0-9+.-]*:/i.test(link) && !link.startsWith('//') && !link.startsWith('/')) {
        // A malformed escape is still a path to check, not a reason to stop the scan.
        let decoded = link;
        try { decoded = decodeURI(link); } catch { /* keep it as written */ }
        found.push({ line, raw: node.url, path: normalize(join(dirname(file), decoded)).replace(/\/$/, ''), anchored: true });
      }
    } else if (node.type === 'inlineCode' && !onSiblingLine) {
      const named = codePath(node.value);
      if (named) found.push({ line, raw: node.value, ...named });
    }
    if (node.type === 'code' || node.type === 'html') return;
    for (const child of node.children ?? []) visit(child);
  }
  visit(fromMarkdown(markdown));
  return found;
}

function deadPaths(file) {
  const dead = [];
  for (const { line, raw, path, anchored } of namedPaths(readFileSync(join(ROOT, file), 'utf8'), file)) {
    if (!anchored && !file.startsWith('docs/')) continue;
    if (anchored ? !exists(path) : !endsWithTracked(path)) dead.push({ path, report: `${file}:${line} names ${raw}` });
  }
  return dead;
}

/** The paths Git ignores, which are generated or installed rather than missing. */
function ignored(paths) {
  // `node_modules` may be a symbolic link in a worktree, and Git refuses to look past one.
  const installed = paths.filter((path) => path.split('/')[0] === 'node_modules');
  const rest = paths.filter((path) => !installed.includes(path));
  if (!rest.length) return new Set(installed);
  try {
    const out = git(['check-ignore', '-z', '--no-index', '--stdin'], { cwd: ROOT, input: rest.join('\0') });
    return new Set([...installed, ...out.split('\0').filter(Boolean)]);
  } catch (error) {
    if (error.status === 1) return new Set(installed); // nothing else matched
    throw error;
  }
}

test('every repository path a document names exists', () => {
  const candidates = docs.flatMap(deadPaths);
  const skip = ignored(candidates.map(({ path }) => path));
  const dead = candidates.filter(({ path }) => !skip.has(path)).map(({ report }) => report);
  assert.deepEqual(dead, [],
    `document(s) name paths that do not exist. Fix the path, or delete the sentence:\n  ${dead.join('\n  ')}`);
});

test('a path is read from links and inline code, not from fences or sibling repositories', () => {
  const names = (markdown) => namedPaths(markdown, 'docs/x/page.md').map(({ path }) => path);
  assert.deepEqual(names('See [the proxy](../../apps/web/src/proxy.ts).'), ['apps/web/src/proxy.ts']);
  assert.deepEqual(names('The code is in `apps/web/src/proxy.ts`.'), ['apps/web/src/proxy.ts']);
  assert.deepEqual(names('Run `components/trade/outcomes.ts` checks.'), ['components/trade/outcomes.ts']);
  assert.deepEqual(names('```\napps/gone.ts\n```'), [], 'a fenced example is not a claim');
  assert.deepEqual(names('blast-infra keeps it in `docs/deploy.md`.'), [], "another repository's path");
  assert.deepEqual(names('Call `/api/presale/sponsor` with `buy/sell` and `@scope/pkg`.'), [],
    'routes, prose pairs and package names are not repository paths');
  assert.deepEqual(names('[site](https://example.com/apps/x.ts)'), [], 'a URL is not a repository path');
  assert.deepEqual(names('See `.github/pull_request_template.md`.'), ['.github/pull_request_template.md'],
    'a top-level folder that starts with a dot');
  assert.deepEqual(names('![chart](../../apps/web/public/x.png)'), ['apps/web/public/x.png'], 'an image');
  assert.deepEqual(names('`apps/web/src/proxy.ts#L10`'), ['apps/web/src/proxy.ts'], 'a line anchor');
  assert.deepEqual(names('Build `./apps/web/src/proxy.ts`.'), ['apps/web/src/proxy.ts'], 'a leading ./ on a top-level folder');
  assert.deepEqual(names('[odd](../%zz.md)'), ['docs/%zz.md'], 'a malformed escape does not throw');
  assert.deepEqual(names('<!-- `apps/gone.ts` -->'), [], 'an HTML comment is not a claim');
  assert.deepEqual(names('blast-infra: see [ours](../../apps/web/src/proxy.ts)'), ['apps/web/src/proxy.ts'],
    'a link on a sibling-repository line is still checked');
});

test('a path that is gone fails, so the check can see a dead path at all', () => {
  const named = namedPaths('See `apps/web/src/never-was.ts` and [old](../../docs/never-was.md).', 'docs/x/page.md');
  assert.deepEqual(named.filter(({ path, anchored }) => (anchored ? !exists(path) : !endsWithTracked(path))).length, 2);
  assert.ok(named.every(({ anchored }) => anchored));
  const dotted = namedPaths('Build `./apps/web/never-was/Dockerfile`.', 'docs/x/page.md');
  assert.deepEqual(dotted.map(({ path, anchored }) => [path, anchored, exists(path)]),
    [['apps/web/never-was/Dockerfile', true, false]], 'a dead ./ path fails like the bare one');
  assert.ok(!endsWithTracked('components/never-was/never-was.ts'));
  const unanchored = namedPaths('See `components/never-was/never-was.ts`.', 'docs/x/page.md');
  assert.deepEqual(unanchored.map(({ anchored }) => anchored), [false]);
  assert.ok(!endsWithTracked(unanchored[0].path), 'an unanchored dead path fails through the scan too');
  assert.ok(exists('scripts/docs-reachable.test.mjs'), 'and a real one passes');
  assert.deepEqual([...ignored(['node_modules/effect/AGENTS.md', 'apps/web/src/never-was.ts'])],
    ['node_modules/effect/AGENTS.md'], 'an installed path is allowed; a missing source file is not');
  assert.ok(ignored(['apps/web/.next/server/x.js']).has('apps/web/.next/server/x.js'),
    'a generated path Git ignores is allowed too');
});
