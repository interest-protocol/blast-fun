import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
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

test('native controls, copied classes and ARIA stand-ins fail even inside blocks', () => {
  for (const code of [
    '<button />', '<input type="radio" />', '<textarea/>', '<select/>', '<dialog />',
    '<div role={"switch"}/>', '<div role="tablist"/>', '<span className="k-btn pri"/>',
    '<div className={clsx("k-sw", active)}/>', 'React.createElement("button")',
  ]) assert.ok(scan(code, 'apps/web/src/components/blast-ui/blocks/new/Page.tsx').length, code);
});

test('bypasses through aliases, namespaces, reexports or direct library imports fail', () => {
  for (const code of [
    'import {Button as Tap} from "../../components/blast-ui/Button.tsx"',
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
