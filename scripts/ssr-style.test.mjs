import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Linter } from 'eslint';
import tsParser from '@typescript-eslint/parser';
import { ssrStyle } from './eslint/ssr-style.mjs';
import ledger from './eslint/ssr-style-legacy.json' with { type: 'json' };

const ROOT = new URL('../', import.meta.url);
const config = [{
  files: ['**/*.tsx'],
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
  assert.deepEqual(lint('node.style.setProperty("--p", "1");'), []);
  assert.deepEqual(lint('node.style.cssText = "width: 4px";', 'apps/web/src/components/presale-pages/csp-style.tsx'), []);
});

test('the ledger covers a file up to its count, and no further', () => {
  const file = 'apps/web/src/components/social/post/PostCard.tsx';
  assert.equal(ledger[file].count, 1);
  assert.deepEqual(lint('const x = <span style={held.style} />;', file), []);
  assert.deepEqual(lint('const x = <><span style={held.style} /><b style={{ top: 1 }} /></>;', file), ['style']);
});

test('the ledger only shrinks: sorted, with a reason, and every entry still has exactly its count', () => {
  const files = Object.keys(ledger);
  assert.deepEqual(files, [...files].sort(), 'keep ssr-style-legacy.json sorted');
  for (const file of files) {
    const { count, why } = ledger[file];
    assert.ok(why && count > 0, `${file} needs a count and a reason`);
    const open = countOpen(readFileSync(new URL(file, ROOT), 'utf8'), file);
    assert.equal(open, count, `${file} has ${open} unguarded style sites, the ledger says ${count}: update ssr-style-legacy.json`);
  }
});

// The rule's own counting, without the ledger: lint a copy of the file under a name the ledger does not know.
function countOpen(source, file) {
  return new Linter({ cwd: ROOT.pathname }).verify(source, config, { filename: file.replace(/\.tsx$/, '.unledgered.tsx') }).filter((message) => message.messageId).length;
}
