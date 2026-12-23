import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitEnv } from './git-env.mjs';
import { newIssues, themeFiles, themeProperties } from './ui-kit-rules.mjs';

const tokens = themeProperties(themeFiles.map(file => readFileSync(file, 'utf8')));
const page = 'apps/web/src/app/new/page.tsx';
const sheet = 'apps/web/src/components/new/Panel.module.css';
const scan = (code, file = page, before = '') => newIssues(file, before, code, tokens);

test('new pages use kit components and consume theme tokens', () => {
  assert.deepEqual(scan('import {Switch} from "#web/components/blast-ui/kit/Switch.tsx"; <Switch aria-label="Public" />'), []);
  assert.deepEqual(scan('.panel { color:var(--ink); background:var(--board-tint-8); border-radius:var(--rd-l); }', sheet), []);
  assert.deepEqual(scan('<a href="#abc">#12345</a>'), []);
  assert.deepEqual(scan('.swatch { color:currentColor; background: transparent; }', sheet), []);
  assert.deepEqual(scan('<button/>', 'apps/web/src/components/blast-ui/kit/KitButton.tsx'), []);
});

test('type stays on the scale: sizes, fluid sizes and weights, alone or in the shorthand', () => {
  const type = declaration => scan('.a { ' + declaration + '; }', sheet).map(({ message }) => /size|weight/.exec(message)[0]);
  for (const good of [
    'font-size:.875rem', 'font-size:14px', 'font-size:inherit', 'font-size:.92em', 'font-size:var(--text-sm)', 'font-size:clamp(1rem, 5vw, 1.5rem)',
    'font:600 1.5rem/1.75rem var(--display)', 'font:inherit', 'font:.75rem/1.25rem var(--mono)', 'font-weight:650', 'font-weight:inherit', 'font-weight:var(--strong)',
    'font-size:clamp(1rem, calc(1vw + 8px), 1.5rem)', 'font-size:min(1rem, 4vw)', 'font:600 1em/19px var(--font)', 'font:italic 500 1rem / 11px var(--font)', 'font-size:calc(1em - 1px)',
    'font:1rem / 1 var(--font)', 'font:var(--strong) 1rem/1.5 var(--font)', 'font:600 var(--text-sm) / 1.4 var(--font)',
  ]) assert.deepEqual(type(good), [], good);
  for (const small of ['font-size:.6875rem', 'font-size:11px', 'font-size:13.5px', 'font-size:clamp(.625rem, 5vw, 1.5rem)', 'font:600 1.625rem/2rem var(--display)', 'font:500 clamp(1rem, 4vw, 1.3rem)/1 var(--font)',
    'font-size:max(1rem, 19px)', 'font-size:calc(1rem + 3px)', 'font-size:11PX', 'font-size:9pt', 'font-size:small', 'font:italic 500 11px/1rem var(--font)',
    'font:var(--strong) 11px/1.5 var(--font)', 'font:600 calc(1rem + 3px)/1 var(--font)']) {
    assert.deepEqual(type(small), ['size'], small);
  }
  for (const odd of ['font-weight:565', 'font-weight:bold', 'font-weight:800 !important', 'font:450 1rem/1.5rem var(--font)', 'font:italic 565 var(--text-sm)/1 var(--font)']) assert.deepEqual(type(odd), ['weight'], odd);
  assert.deepEqual(type('font:750 11px/1rem var(--font)'), ['size', 'weight']);
  const inline = style => scan('<p style={{ ' + style + ' }} />').map(({ message }) => /size|weight/.exec(message)[0]);
  assert.deepEqual(inline('fontSize: 10, fontWeight: 565'), ['size', 'weight']);
  assert.deepEqual(inline('fontSize: "11px"'), ['size']);
  assert.deepEqual(inline('fontSize: 14, fontWeight: 600, color: "inherit"'), []);
  assert.deepEqual(scan('<text fontSize="54" />; const chart = { fontSize: 11 };'), [], 'artwork and chart settings are not text styles');
});

test('a field takes its box from the kit: no fill, edge or ring of its own on a page', () => {
  const box = css => scan(css, sheet).filter(({ message }) => message.startsWith('A field draws its own box')).length;
  assert.equal(box('.why textarea { background: var(--raised); box-shadow: inset 0 0 0 1px var(--hair); }'), 2);
  assert.equal(box('.name > input:focus { box-shadow: var(--field-focus); }'), 1);
  assert.equal(box('.pick { background: var(--control-field); box-shadow: var(--control-field-edge); }'), 2);
  assert.equal(box('.why textarea { box-shadow: 0 0 0 1px var(--hair); }'), 1, 'an offset of 0 is still an edge');
  assert.equal(box('input.mine:is(:hover, :focus) { border: 1px solid var(--hair); }'), 1);
  assert.equal(box('.name { background: var(--raised); box-shadow: inset 0 0 0 1px var(--hair); } .name input { background: transparent; }'), 2, 'a box around a see-through input');
  assert.equal(box('.why textarea { min-height: 3.5rem; background: transparent; border: 0; box-shadow: none; }'), 0);
  assert.equal(box('.inputs { background: var(--raised); } .a input + span { background: var(--raised); }'), 0);
  assert.equal(box('.size input[type="range"] { background: var(--track); }'), 0);
});

test('a page takes its width from the shell, not from a cap of its own', () => {
  const caps = css => scan(css, sheet).filter(({ message }) => message.startsWith('The shell sets how wide a page is')).length;
  assert.equal(caps('.page { max-width: 73.75rem; margin: 0 auto; }'), 1);
  assert.equal(caps('.page { max-inline-size: 1200px; }'), 1);
  assert.equal(caps('.page { max-width: min(80rem, 100%); }'), 1);
  assert.equal(caps('.page { max-width: var(--home-measure); }'), 1);
  assert.equal(caps('.page { max-width: calc(80rem); }'), 1, 'a cap inside calc is a cap');
  assert.equal(caps('.page { max-width: calc(67.5rem + 2 * var(--page-gutter)); }'), 1);
  assert.equal(caps('.page { width: min(80rem, 100%); }'), 1, 'and so is a width that stops growing');
  assert.equal(caps('.map { width: 80rem; } .form { width: min(45rem, 100%); max-width: calc(100% - 50rem); }'), 0, 'a drawing, a short column and the room beside a box are not page caps');
  assert.equal(caps('.form { max-width: 45rem; } .copy { max-inline-size: 60ch; } .wide { max-width: 100%; }'), 0, 'one short column, a line of text and a full width stay free');
  assert.equal(caps('@container (max-width: 80rem) { .row { gap: 1rem; } }'), 0);
});

test('native controls, copied classes and ARIA stand-ins fail even inside blocks', () => {
  for (const code of [
    '<button />', '<input type="radio" />', '<textarea/>', '<select/>', '<dialog />', '<details><summary>Fees</summary></details>',
    '<div role={"switch"}/>', '<div role="tablist"/>', '<span className="k-btn pri"/>',
    '<div className={clsx("k-sw", active)}/>', 'React.createElement("button")',
    '<Link className={`btn-${tone}`} href="/"/>', '<Link className="icon-btn" href="/"/>',
  ]) assert.ok(scan(code, 'apps/web/src/components/blast-ui/blocks/new/Page.tsx').length, code);
});

test('bypasses through aliases, namespaces, reexports or direct library imports fail', () => {
  for (const code of [
    'import {ButtonBase as Tap} from "../../components/blast-ui/ButtonBase.tsx"',
    'export * from "#web/components/blast-ui/kit/../ButtonBase"',
    'import * as Toggle from "@base-ui/react/switch"',
    'const ui = require("@base-ui/react/button")',
    'import("#web/components/blast-ui/TextField.tsx")',
    'import {ActionButton} from "#web/components/blast-ui/kit/ActionButton.tsx"',
  ]) assert.ok(scan(code).length, code);
});

test('aliases used again count even if the import was already present', () => {
  for (const [prefix, jsx] of [
    ['import {Button as Tap} from "@base-ui/react/button";', '<Tap/>'],
    ['import * as Base from "@base-ui/react";', '<Base.Button/>'],
  ]) assert.equal(scan(prefix + jsx, page, prefix).length, 1);
});

test('a file that opens an older sheet may take its shared head; a new file may not open one', () => {
  const opens = 'import {Sheet} from "#web/components/blast-ui/Sheet.tsx"; <Sheet/>;';
  const withHead = 'import {Sheet, SheetClose, SheetHeading} from "#web/components/blast-ui/Sheet.tsx"; <Sheet><SheetHeading/><SheetClose/></Sheet>;';
  assert.deepEqual(scan(withHead, page, opens), []);
  assert.ok(scan(withHead).length);
  assert.ok(scan('import {SheetClose} from "#web/components/blast-ui/Sheet.tsx"; <SheetClose/>;').length);
});

test('copying JSX from an existing require or dynamic import counts as a new control', () => {
  for (const [prefix, jsx] of [
    ['const Base = require("@base-ui/react");', '<Base.Button/>'],
    ['const { Button: Tap } = require("@base-ui/react");', '<Tap/>'],
    ['const Tap = require("@base-ui/react").Button;', '<Tap/>'],
    ['const Base = await import("@base-ui/react");', '<Base.Switch/>'],
  ]) {
    const before = prefix + 'const first = ' + jsx + ';';
    assert.deepEqual(scan(before, page, before), []);
    assert.equal(scan(before + 'const copy = ' + jsx + ';', page, before).length, 1);
  }
  assert.deepEqual(scan('const Base = require("./Card"); <Base.Card/>'), []);
});

test('local CSS colors, tints, overrides and new theme branches fail', () => {
  for (const css of [
    'color:red', 'color: var(--ink,#fff)', 'background: linear-gradient(white, transparent)',
    'outline: 1px solid #1234', 'fill:oklch(90% .3 160)', 'color:rgb(0 0 0 / 10%)',
    '--custom: color-mix(in srgb,var(--ink) 4%,transparent)', '--ink:var(--muted)',
    '--rd-s: 9px', '--c-ink: inherit', 'border-radius:11px', 'color-scheme:dark',
    'font-family:Arial', 'box-shadow:0 0 2px currentColor',
  ]) assert.ok(scan('.local {' + css + '}', sheet).length, css);
  for (const css of [
    '[data-theme=dark] .x { color:var(--ink) }',
    '@media (prefers-color-scheme: dark) {.x { color:var(--ink); }}',
    '.x :global(.k-btn) { background:var(--down); }',
  ]) assert.ok(scan(css, sheet).length, css);
});

test('inline styles, SVG and scripted theme overrides are checked', () => {
  for (const code of [
    '<svg fill="#222222" />', '<div style={{backgroundColor:"red"}}/>',
    'el.style.setProperty("--ink", value)', '<div data-theme={mode}/>',
    '<div style={{"--pink": accent}}/>', 'const color = "rgba(10,20,30,.4)"',
  ]) assert.ok(scan(code).length, code);
});

test('previous debt is per file and occurrence, and substitutions are checked', () => {
  const old = '.a {color:#333}';
  assert.deepEqual(scan('\n' + old, sheet, old), []);
  assert.equal(scan(old + old, sheet, old).length, 1);
  assert.equal(scan('\n.a {color:#444}', sheet, old)[0].line, 2);
  assert.deepEqual(scan('.a {color:var(--muted)}', sheet, old), []);
});

test('distinguish ordinary copy and fragment links from conditional controls and paints', () => {
  assert.deepEqual(scan('const title = "Order #123"; const url = "/coins#abc"; <svg fill="url(#abc)" />'), []);
  assert.equal(scan('<div role={on ? "switch" : "button"}/>').length, 2);
  assert.equal(scan('<div style={{backgroundColor: dark ? "red" : "blue"}}/>').length, 2);
  assert.equal(scan('<svg stroke={ok ? "#abc" : "var(--ink)"} />').length, 1);
  assert.equal(scan('const tint = "#123456";').length, 1);
});

test('a checkout without origin/dev must name a base instead of reporting a clean diff', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'blast-ui-base-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd, env: gitEnv });
  const lint = fileURLToPath(new URL('./lint-ui-kit.mjs', import.meta.url));
  const env = { ...gitEnv, GITHUB_ACTIONS: 'false', BLAST_UI_BASE: '' };
  // An inherited path would make Git fail before the missing-base check.
  for (const vars of [env, { ...env, GIT_DIR: join(cwd, 'absent'), GIT_WORK_TREE: cwd }]) {
    const result = spawnSync(process.execPath, [lint], { cwd, encoding: 'utf8', env: vars });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Missing origin\/dev.*BLAST_UI_BASE/);
  }
});

test('createElement counts each restricted identifier and member use', () => {
  for (const [prefix, call] of [
    ['import {Button as Tap} from "@base-ui/react/button";', 'React.createElement(Tap)'],
    ['import * as Base from "@base-ui/react";', 'createElement(Base.Button)'],
    ['const Base = require("@base-ui/react");', 'React.createElement(Base["Button"])'],
  ]) {
    const before = prefix + call + ';';
    assert.deepEqual(scan(before, page, before), []);
    assert.equal(scan(before + call, page, before).length, 1);
  }
  assert.deepEqual(scan('React.createElement(Card); createElement("div")'), []);
});

test('a press has three sizes: a control, a wide row or card, a bare glyph', () => {
  const press = rule => scan(rule, sheet).some(({ message }) => /scale\(\.97\)/.test(message));
  for (const good of ['.a:active { transform: scale(.97); }', '.row:active { transform: scale(0.99); }', '.a:active svg { transform: translateY(-8px) scale(.94); }', '.a:active { transform: none; }', '.a:hover { transform: scale(1.05); }',
    '.a:active { transform: scale(var(--press)); }', '.a:active { scale: .97; }', '.a:active { transform: scale(1); }', '.a:active { scale: calc(.97 * 2 / 2); }', '.a:active { transform: scaleX(-1); }']) assert.equal(press(good), false, good);
  for (const odd of ['.a:active { transform: scale(.92); }', '.a:active:not(:disabled) { transform: scale(.985); }', '.a:active > i { transform: scale(.9); }',
    '.a:active { transform: scale( .8 ); }', '.a:active { scale: .8; }', '.a:active { scale: 1 90%; }', '.a:active { transform: scaleX(.8); }', '.a:active { scale: +.8; }', '.a:active { transform: scale(8e-1); }', '.a { &:active { transform: scale(.8); } }', '.a:active { svg { transform: scale(.8); } }']) assert.equal(press(odd), true, odd);
});

test('inline radius values follow the same scale as CSS', () => {
  for (const value of ['"11px"', '11', 'wide ? "var(--rd-l)" : "9px"', 'customRadius']) {
    assert.equal(scan('<div style={{borderRadius: ' + value + '}} />').length, 1);
  }
  assert.deepEqual(scan('<div style={{borderRadius: wide ? "var(--rd-l)" : 0, borderTopLeftRadius: "50%"}} />'), []);
});

test('a main button that can be off says why, through MainAction', () => {
  const main = jsx => scan(jsx).filter(({ message }) => /MainAction/.test(message)).length;
  assert.equal(main('<KitButton size="xl" variant="primary" disabled={!ready}>Create</KitButton>'), 1);
  assert.equal(main('<KitButton aria-disabled={off} size={"xl"} variant={"primary"} />'), 1);
  assert.equal(main("<KitButton size='xl' variant={'primary'} disabled />"), 1);
  for (const fine of ['<KitButton size="xl" variant="primary">Done</KitButton>', '<KitButton size="xl" variant="primary" disabled={false}>Done</KitButton>', '<KitButton size="sm" variant="primary" disabled={off}>Save</KitButton>',
    '<KitButton size="xl" disabled={off}>Undo</KitButton>', '<MainAction block={block} verb="Create" />']) assert.equal(main(fine), 0, fine);
  const old = '<KitButton size="xl" variant="primary" disabled={off} />';
  assert.equal(scan('<><KitButton size="xl" variant="primary" disabled={off} /></>', page, '<>' + old + '</>').length, 0, 'an old one is counted, not blocked');
});
