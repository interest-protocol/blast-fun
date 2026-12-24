import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { Linter } from 'eslint';
import { sharedPatterns } from './eslint/shared-patterns.mjs';
import cssLegacy from './shared-patterns-css-legacy.json' with { type: 'json' };

function lint(code, filename = 'apps/web/src/components/NewFeature.tsx') {
  return new Linter().verify(code, [{
    files: ['**/*.tsx'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { 'blast-ui': { rules: { 'shared-patterns': sharedPatterns } } },
    rules: { 'blast-ui/shared-patterns': 'error' },
  }], { filename });
}

test('new screens use the shared tabs, empty state and dropdown trigger', () => {
  assert.equal(lint('const x = <Seg aria-label="Source" items={[]} value="a" onValueChange={f} />').length, 0);
  assert.equal(lint('const x = <div className="k-seg" role="tablist" />').at(0)?.messageId, 'seg');
  assert.equal(lint('const x = <div className={clsx("k-seg", styles.sources)} />').at(0)?.messageId, 'seg');
  assert.equal(lint('const x = <div className={`card empty ${styles.pad}`} />').at(0)?.messageId, 'empty');
  assert.equal(lint('const x = <svg><path d="m6 9 6 6 6-6" /></svg>').at(0)?.messageId, 'chevron');
  assert.equal(lint('const x = <div role="tablist" aria-label="Views" />').at(0)?.messageId, 'tablist');
  // Words that merely contain the class names are fine.
  assert.equal(lint('const x = <div className="segment emptyRow" />').length, 0);
});

test('vertical chevrons signal a disclosure, never a correction, retry or price', () => {
  const alias = 'import { ControlChevron as Mark } from "#web/components/blast-ui/ControlChevron.tsx"; ';
  assert.equal(lint(alias + 'const x = <Button><span>Add logo<Mark /></span></Button>')[0]?.messageId, 'chevronAction');
  assert.equal(lint('const x = <Button aria-haspopup={false}>Retry<ControlChevron /></Button>')[0]?.messageId, 'chevronAction');
  assert.equal(lint('const x = <span>+5%<ChevronUpIcon /></span>')[0]?.messageId, 'chevronAction');
  assert.equal(lint('const x = <svg><path d="m6 15 6-6 6 6" /></svg>')[0]?.messageId, 'chevron');
  assert.equal(lint(alias + 'const x = <Button aria-expanded={false}>Advanced<Mark /></Button>').length, 0);
  assert.equal(lint('const x = <Button aria-haspopup="dialog">More<ControlChevron /></Button>').length, 0);
  assert.equal(lint('const x = <summary>Details<ControlChevron /></summary>').length, 0);
  assert.equal(lint('const x = <a href="/profile">Profile<NextIcon /></a>').length, 0);
});

test('the primitives themselves own the markup', () => {
  const file = 'apps/web/src/components/blast-ui/kit/Seg.tsx';
  assert.equal(lint('const x = <div className="k-seg" />', file).length, 0);
});

test('an icon is drawn once, in Icons.tsx', () => {
  const drawing = 'const x = <svg viewBox="0 0 24 24"><path d="M4 7h16" /></svg>';
  const spread = 'const line = { fill: "none", viewBox: "0 0 24 24" }; const x = <svg {...line} />';
  const kit = 'apps/web/src/components/blast-ui/kit/NewControl.tsx';
  for (const code of [drawing, spread, 'const x = <svg viewBox={"0 0 24 24"} />', 'const x = <svg viewBox={`0 0 24 24`} />', 'const x = <svg viewBox="0,0  24,24" />']) {
    assert.equal(lint(code)[0]?.messageId, 'icon');
    assert.equal(lint(code, kit)[0]?.messageId, 'icon', 'the kit imports its icons too');
    assert.equal(lint(code, 'apps/web/src/components/blast-ui/Icons.tsx').length, 0);
  }
  assert.equal(lint('const x = <svg viewBox="0 0 100 30" />', kit).length, 0, 'a chart is not an icon');
  assert.equal(lint('const x = { viewBox: (box) => box === "0 0 24 24" }', kit).length, 0, 'only a drawing\'s own box counts');
  assert.equal(lint('const x = <CloseIcon size={18} />', kit).length, 0);
  // The ledger covers what a file has today, not one more.
  const spinner = 'apps/web/src/components/blast-ui/kit/Spinner.tsx';
  assert.equal(lint(drawing, spinner).length, 0);
  assert.equal(lint(`${drawing}; const y = <svg viewBox="0 0 24 24" />`, spinner).length, 1);
});

test('a transaction form takes its facts, reasons and errors as props, never as free text', () => {
  const form = 'const x = <TransactionForm facts={facts} />; ';
  for (const file of ['apps/web/src/components/social/NewForm.tsx', 'apps/web/src/components/blast-ui/blocks/coin/NewForm.tsx']) {
    assert.equal(lint(form, file).length, 0);
    assert.equal(lint(`${form}const y = <p>Prices can move.</p>`, file)[0]?.messageId, 'formText');
    assert.equal(lint('const y = <p>An article.</p>', file).length, 0);
  }
  const text = '<p>Prices can move.</p>';
  for (const other of [`import { TransactionForm as Form } from 'x'; const x = <Form />; const y = ${text}`, `const x = <Kit.TransactionForm />; const y = ${text}`]) {
    assert.equal(lint(other, 'apps/web/src/components/blast-ui/kit/NewForm.tsx')[0]?.messageId, 'formText');
  }
  const search = `import { TransactionForm as Form } from 'x'; const x = <Search.Form />; const y = ${text}`;
  assert.equal(lint(search, 'apps/web/src/components/social/NewForm.tsx').length, 0, 'another part of that name is not the form');
});

const SOURCE = new URL('../apps/web/src/', import.meta.url);
// Separate shells keep their own themes.
const SKIP = /^(components\/(launchpad|mission-control)|app\/\((mission-control|launchpad)\))\//;
const SELECTED = /aria-(selected|current|pressed)|:checked|\[data-(selected|active)\]|\.(on|active|selected)\b/;
const PINK = /var\(--(pink(-soft|-soft-2|-text|-line|-ink)?|action)\)|#ff4c98|#d61b70|#c0125e|#ff80b8/i;
// Corners come from the approved boards' radius scale (3–26px, now rem: px / 16), the shared
// --r-* roles, a pill (999px) or a circle; anything else is an arbitrary value.
const BOARD_RADII = /^(0\.125|0\.1875|0\.25|0\.3125|0\.375|0\.4375|0\.5|0\.5625|0\.625|0\.6875|0\.75|0\.8125|0\.875|0\.9375|1|1\.0625|1\.125|1\.25|1\.375|1\.5|1\.625)rem$/;
// The V2 kit's own radius roles (`--rd-*`, set on `[data-blast-ui]` by the generated kit.css), with an
// optional board-radius fallback for a module rendered outside the kit root.
const KIT_ROLE = new RegExp(`^var\\(--rd-(xs|s|m|l|f|board|toolbar|inset|display)(,\\s*${BOARD_RADII.source.slice(1, -1)})?\\)$`);
const ROLE_SAFE = { test: (part) => BOARD_RADII.test(part) || KIT_ROLE.test(part) || /^(0|[1-4]px|999px|62\.4375rem|50%|inherit|var\(--r-[a-z-]+\)|calc\(.*\))$/.test(part) };

async function modules() {
  const files = await readdir(SOURCE, { recursive: true });
  return files.map((file) => file.replaceAll('\\', '/')).filter((file) => file.endsWith('.module.css') && !SKIP.test(file));
}

function rules(css) {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => [selector.trim(), body]);
}

test('selected, current and pressed states are never pink (only ledgered legacy remains)', async () => {
  const over = [];
  for (const file of await modules()) {
    if (file.startsWith('components/blast-ui/')) continue;
    const css = await readFile(new URL(file, SOURCE), 'utf8');
    const count = rules(css).filter(([selector, body]) => SELECTED.test(selector) && PINK.test(body.replace(/--[\w-]+\s*:[^;]*;/g, ''))).length;
    const allowed = cssLegacy.pinkSelection[file] ?? 0;
    if (count > allowed) over.push(`${file}: ${count} > ${allowed}`);
  }
  assert.deepEqual(over, []);
});

test('Home corner roles stay on the shared design scale', async () => {
  const tokens = await readFile(new URL('components/blast-ui/blast-ui.css', SOURCE), 'utf8');
  for (const [role, size] of Object.entries({ board: 22, toolbar: 10, inset: 7, display: 15 })) {
    const value = tokens.match(new RegExp(`--rd-${role}:\\s*([.0-9]+)rem;`))?.[1];
    assert.equal(Number(value) * 16, size, role);
    assert.ok(BOARD_RADII.test(`${Number(value)}rem`), role);
  }
});

test('corners use the shared radius roles (only ledgered legacy remains)', async () => {
  const over = [];
  for (const file of await modules()) {
    const css = await readFile(new URL(file, SOURCE), 'utf8');
    let count = 0;
    for (const [, body] of rules(css)) {
      for (const [, value] of body.matchAll(/border(?:-(?:top|bottom)-(?:left|right))?-radius\s*:\s*([^;]+)/g)) {
        count += value.trim().replace(/\s*!important$/, '').split(/\s+(?![^(]*\))/).filter((part) => !ROLE_SAFE.test(part)).length;
      }
    }
    const allowed = cssLegacy.radius[file] ?? 0;
    if (count > allowed) over.push(`${file}: ${count} > ${allowed}`);
  }
  assert.deepEqual(over, []);
});

// Touch rules keep physical px (44px targets, 16px input text so iOS never zooms, hit-area insets).
function withoutCoarseBlocks(css) {
  let out = css;
  for (let start = out.search(/@media[^{]*pointer:\s*coarse[^{]*\{/); start !== -1; start = out.search(/@media[^{]*pointer:\s*coarse[^{]*\{/)) {
    let depth = 0;
    let end = out.indexOf('{', start);
    for (; end < out.length; end++) {
      if (out[end] === '{') depth++;
      else if (out[end] === '}' && --depth === 0) break;
    }
    out = out.slice(0, start) + out.slice(end + 1);
  }
  return out;
}

const CATALOG_CSS = /(^|\/)example-[^/]*\.module\.css$|\.example\.module\.css$/;

test('lengths are rem so every page keeps the board proportions at any width', async () => {
  // 16px = 1rem at the 1440px board; px stays only for hairlines (<= 1.5px), media queries and 44/48px touch minimums.
  // Ours, not the boards', and permanent: catalog CSS styles only the catalog frames (`/dev/ui/frame/<id>`), which
  // stage each block on a fixed 1100px stage and never reach a user, so viewport proportions cannot apply to it.
  // It comes in two spellings, `X.example.module.css` and `example-X.module.css`; both are imported only by catalog code.
  const files = [...(await modules()).filter((file) => !file.startsWith('components/legal/') && !CATALOG_CSS.test(file)), 'components/blast-ui/blast-ui.css'];
  // Ours, and temporary: the `px` ledger. The V2 kit glue (blast-ui/kit, blast-ui/blocks, social/app-home) aligns with
  // offsets in the generated kit.css, which is all px, while blast-ui.css clamps the phone root from 16px at 390px to
  // 18px from ~439px. Converting only the glue breaks that alignment on phones wider than 390px (the sticky tabs slid under
  // the header, the lane pill met the tab bar), so those files keep their px, at most at the ledgered count. The
  // follow-up teaches apps/web/scripts/port-kit.py to emit rem and flips these files in the same PR; delete the ledger then.
  const over = [];
  for (const file of files) {
    const css = withoutCoarseBlocks(await readFile(new URL(file, SOURCE), 'utf8'));
    const found = [];
    for (const [selector, body] of rules(css)) {
      for (const [length, px] of body.matchAll(/(-?\d*\.?\d+)px\b/g)) {
        const value = Math.abs(Number(px));
        if (value > 1.5 && value !== 44 && value !== 48) found.push(`${file} ${selector.split('\n').pop().trim().slice(0, 60)}: ${length}`);
      }
    }
    const allowed = cssLegacy.px[file] ?? 0;
    if (found.length > allowed) over.push(`${file}: ${found.length} > ${allowed}`, ...found);
  }
  assert.deepEqual(over, []);
});
