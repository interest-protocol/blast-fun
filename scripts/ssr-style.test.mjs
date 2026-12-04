import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Linter } from 'eslint';
import tsParser from '@typescript-eslint/parser';
import { ssrStyle } from './eslint/ssr-style.mjs';
import ledger from './eslint/ssr-style-legacy.json' with { type: 'json' };

const ROOT = new URL('../', import.meta.url);
const config = [{
  files: ['**/*.ts', '**/*.tsx'],
  languageOptions: { parser: tsParser, parserOptions: { ecmaFeatures: { jsx: true } } },
  plugins: { 'blast-ui': { rules: { 'ssr-style': ssrStyle } } },
  rules: { 'blast-ui/ssr-style': 'error' },
}];
const lint = (code, filename = 'apps/web/src/components/NewFeature.tsx') => new Linter({ cwd: ROOT.pathname }).verify(code, config, { filename }).map((message) => message.messageId);

// The test runner applies no CSP, so a test that reads a style off server markup passes while the site drops it. These
// cases pin the rule that keeps a server-rendered style prop out of the code, whatever the markup test says.
test('a style prop on a plain element must wait for hydration', () => {
  assert.deepEqual(lint('const x = <span style={{ width: 4 }} />;'), ['style']);
  assert.deepEqual(lint('const x = <i style={{ "--p": p } as CSSProperties} />;'), ['style']);
  assert.deepEqual(lint('const x = <div style={ready ? { width: 4 } : undefined} />;'), ['style']);
  assert.deepEqual(lint('function A() { const hydrated = useHydrated(); return <span style={hydrated ? { width: 4 } : undefined} />; }'), []);
  assert.deepEqual(lint('function A() { const mounted = useHydrated(); return <span style={mounted ? { width: 4 } : undefined} />; }'), []);
  assert.deepEqual(lint('function A() { const hydrated = useState(false); return <span style={hydrated ? { width: 4 } : undefined} />; }'), ['style']);
  // A binding written again later no longer means "after hydration".
  assert.deepEqual(lint('function A() { let hydrated = useHydrated(); hydrated = true; return <span style={hydrated ? { width: 4 } : undefined} />; }'), ['style']);
  assert.deepEqual(lint('function A() { let hydrated = useHydrated(); return <span style={hydrated ? { width: 4 } : undefined} />; }'), []);
  // A same-named prop in another component of the file is not the hook's result.
  assert.deepEqual(lint('function A() { const hydrated = useHydrated(); return null; } function B({ hydrated }) { return <span style={hydrated ? { width: 4 } : undefined} />; }'), ['style']);
  assert.deepEqual(lint('function A() { const hydrated = useHydrated(); return <ul>{rows.map((row) => <li style={hydrated ? row.style : undefined} />)}</ul>; }'), []);
});

test('components and spreads: a component may forward its style to server HTML, so it is held to the same rule', () => {
  assert.deepEqual(lint('const x = <Toaster style={style} />;'), ['style']);
  assert.deepEqual(lint('function A() { const hydrated = useHydrated(); return <Toaster style={hydrated ? style : undefined} />; }'), []);
  assert.deepEqual(lint('const x = <span {...dyn({ width: 4 })} />;'), ['dyn']);
  assert.deepEqual(lint('const x = <span {...props} />;'), []);
});

test('writing a style as an attribute or as cssText is flagged', () => {
  assert.deepEqual(lint('node.setAttribute("style", "width: 4px");'), ['write']);
  assert.deepEqual(lint('node.style.cssText = "width: 4px";'), ['write']);
  assert.deepEqual(lint('node["setAttribute"]("style", "width: 4px");'), ['write']);
  assert.deepEqual(lint('node.style["cssText"] = "width: 4px";'), ['write']);
  assert.deepEqual(lint('node.setAttribute("class", "a");'), []);
  assert.deepEqual(lint('node.style.setProperty("--p", "1");'), []);
  assert.deepEqual(lint('node.style.cssText = "width: 4px";', 'apps/web/src/components/presale-pages/csp-style.tsx'), []);
});

test('every message says what goes wrong: the CSP silently drops a server-rendered style attribute', () => {
  for (const [id, text] of Object.entries(ssrStyle.meta.messages)) assert.match(text, /silently drops/, id);
  assert.match(ssrStyle.meta.messages.style, /after mount/, 'and that a client-set style works');
});

test('plain TypeScript has no ledger', () => {
  const file = 'apps/web/src/components/social/post/PostCard.ts';
  assert.deepEqual(lint('node.style.cssText = "width: 4px";', file), ['write']);
  assert.ok(Object.keys(ledger).every((name) => name.endsWith('.tsx')), 'ssr-style-legacy.json lists .tsx files only');
});

test('the ledger covers a file up to its count, and no further', () => {
  const file = 'apps/web/src/components/social/post/PostCard.tsx';
  assert.equal(ledger[file].style, 1);
  assert.deepEqual(lint('const x = <span style={held.style} />;', file), []);
  assert.deepEqual(lint('const x = <><span style={held.style} /><b style={{ top: 1 }} /></>;', file), ['style']);
});

test('the ledger only shrinks: sorted, with a reason, and every entry still has exactly its counts', () => {
  const files = Object.keys(ledger);
  assert.deepEqual(files, [...files].sort(), 'keep ssr-style-legacy.json sorted');
  for (const file of files) {
    const { why, ...counts } = ledger[file];
    assert.ok(why && Object.keys(counts).length > 0, `${file} needs counts and a reason`);
    assert.deepEqual(countOpen(readFileSync(new URL(file, ROOT), 'utf8'), file), counts, `${file} has other unguarded style sites than the ledger says: update ssr-style-legacy.json`);
  }
});

// The rule's own counting, without the ledger: lint a copy of the file under a name the ledger does not know.
function countOpen(source, file) {
  const counts = {};
  for (const { messageId } of new Linter({ cwd: ROOT.pathname }).verify(source, config, { filename: file.replace(/\.tsx$/, '.unledgered.tsx') })) if (messageId) counts[messageId] = (counts[messageId] ?? 0) + 1;
  return counts;
}

/** Entries that are new, or whose count went up, against the ledger on the target branch. */
export function ledgerGrowth(before, after) {
  return Object.entries(after).flatMap(([file, entry]) => Object.entries(entry)
    .filter(([kind, count]) => kind !== 'why' && count > (before[file]?.[kind] ?? 0))
    .map(([kind, count]) => `${file} ${kind}: ${before[file]?.[kind] ?? 0} -> ${count}`));
}

test('ledgerGrowth names every new or larger allowance', () => {
  const before = { 'a.tsx': { style: 2, why: 'x' } };
  assert.deepEqual(ledgerGrowth(before, { 'a.tsx': { style: 2, why: 'x' } }), []);
  assert.deepEqual(ledgerGrowth(before, { 'a.tsx': { style: 1, why: 'x' } }), []);
  assert.deepEqual(ledgerGrowth(before, { 'a.tsx': { style: 3, why: 'x' } }), ['a.tsx style: 2 -> 3']);
  assert.deepEqual(ledgerGrowth(before, { 'a.tsx': { style: 2, dyn: 1, why: 'x' } }), ['a.tsx dyn: 0 -> 1']);
  assert.deepEqual(ledgerGrowth(before, { 'b.tsx': { dyn: 1, why: 'x' } }), ['b.tsx dyn: 0 -> 1']);
});

// On a pull request, CI checks out the merge commit at depth 2, so its first parent is the target branch as GitHub merged it
// (the react-doctor step in contributor.yml reads it the same way); `origin/<base>` is not fetched there. Locally, set
// SSR_STYLE_BASE to a ref to compare. Once a baseline is configured, an unreadable one fails the test: it never skips.
// A merge queue run (`merge_group`) checks out the queued merge too, so its first parent is the branch it merges into: the
// pull requests into `main` skip the unit tests (contributor.yml) and reach this check there.
const MERGE_EVENTS = new Set(['pull_request', 'merge_group']);
const LEDGER_PATH = 'scripts/eslint/ssr-style-legacy.json';
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

test('the ledger never grows against the target branch', (t) => {
  const base = process.env.SSR_STYLE_BASE ?? (MERGE_EVENTS.has(process.env.GITHUB_EVENT_NAME) ? 'HEAD^1' : '');
  if (!base) return t.skip('not a pull request or merge queue run, and no SSR_STYLE_BASE given');
  try {
    git('rev-parse', '--verify', '--quiet', `${base}^{commit}`);
  } catch {
    assert.fail(`the baseline ${base} is not in this checkout: fetch it (a PR run needs fetch-depth 2) so the ledger can be compared`);
  }
  let text;
  try {
    text = git('cat-file', 'blob', `${base}:${LEDGER_PATH}`);
  } catch {
    return t.skip(`${base} has no ledger yet`);
  }
  assert.deepEqual(ledgerGrowth(JSON.parse(text), ledger), [], 'a new site is fixed (a hydrated gate, or a data attribute and a CSS rule), not added to the ledger');
});
