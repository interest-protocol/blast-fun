#!/usr/bin/env node
/**
 * Style names nothing reads: a class in a CSS module no component asks for, and a token no rule or script uses. They
 * pass every other check, and the next person copies them.
 */
import { fileURLToPath } from "node:url";
import ts from "typescript";
import postcss from "postcss";

import { resolve, webSources } from "./unreachable-ui.mjs";

const CSS = /^src\/.*\.css$/;
const MODULE = /\.module\.css$/;
/** `scripts/port-kit.py` writes these from the design boards. A token only a board uses goes with the board. */
const GENERATED = new Set(["src/components/blast-ui/kit/kit.css"]);
const TOKEN = /--[a-z][\w-]*/gi;

/** A script may read a token by name, or build the name: `--lp-${tone}` keeps every token that starts so. */
function tokensRead(sources) {
  const names = new Set(), starts = new Set();
  for (const [file, text] of sources) {
    if (CSS.test(file)) {
      const sheet = postcss.parse(text);
      sheet.walkDecls(({ value }) => { for (const [, name] of value.matchAll(/var\(\s*(--[\w-]+)/g)) names.add(name); });
      sheet.walkAtRules(({ params }) => { for (const [name] of params.matchAll(TOKEN)) names.add(name); });
    } else {
      for (const [name] of text.matchAll(TOKEN)) names.add(name);
      for (const [, start] of text.matchAll(/(--[a-z][\w-]*)\$\{/gi)) starts.add(start);
    }
  }
  return (name) => names.has(name) || [...starts].some((start) => name.startsWith(start));
}

function unusedTokens(sources) {
  const read = tokensRead(sources);
  const unused = new Set();
  for (const [file, text] of sources) {
    if (!CSS.test(file) || GENERATED.has(file)) continue;
    postcss.parse(text).walkDecls(/^--/, ({ prop }) => { if (!read(prop)) unused.add(`${file} ${prop}`); });
  }
  return [...unused];
}

/** The classes a file asks a module for. `null`: it hands the module on or computes a name, so any class may be read. */
function classesAsked(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const modules = new Map();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !MODULE.test(statement.moduleSpecifier.text)) continue;
    const name = statement.importClause?.name?.text ?? statement.importClause?.namedBindings?.name?.text;
    if (name) modules.set(name, { specifier: statement.moduleSpecifier.text, names: new Set() });
  }
  if (modules.size === 0) return [];
  function visit(node) {
    if (ts.isImportDeclaration(node)) return;
    const asked = ts.isIdentifier(node) && modules.get(node.text);
    const { parent } = node;
    if (asked && !(ts.isPropertyAccessExpression(parent) && parent.name === node) && !(ts.isPropertyAssignment(parent) && parent.name === node) && !ts.isJsxAttribute(parent)) {
      if (ts.isPropertyAccessExpression(parent) && parent.expression === node) asked.names?.add(parent.name.text);
      else if (ts.isElementAccessExpression(parent) && parent.expression === node && ts.isStringLiteralLike(parent.argumentExpression)) asked.names?.add(parent.argumentExpression.text);
      else asked.names = null;
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return [...modules.values()];
}

/** The local names in a selector; `:global(…)` names another sheet's. */
function classesIn(selector) {
  const local = selector.replace(/:global\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g, "");
  return [...local.matchAll(/\.([a-z_][\w-]*)/gi)].map(([, name]) => name);
}

function unusedClasses(sources) {
  const asked = new Map([...sources.keys()].filter((file) => CSS.test(file) && MODULE.test(file)).map((file) => [file, new Set()]));
  const ask = (from, specifier, names) => {
    for (const file of resolve(sources, from, specifier)) {
      if (names === null) asked.delete(file);
      else for (const name of names) asked.get(file)?.add(name);
    }
  };
  for (const [file, text] of sources) {
    if (/\.tsx?$/.test(file) && text.includes(".module.css")) for (const { specifier, names } of classesAsked(file, text)) ask(file, specifier, names);
    if (!CSS.test(file)) continue;
    postcss.parse(text).walkDecls("composes", ({ value }) => {
      const [, names, specifier] = /^([^"']+?)(?:\s+from\s+["'](.+)["'])?$/.exec(value);
      if (specifier) ask(file, specifier, names.trim().split(/\s+/));
      else for (const name of names.trim().split(/\s+/)) asked.get(file)?.add(name);
    });
  }
  const unused = new Set();
  for (const [file, names] of asked) {
    postcss.parse(sources.get(file)).walkRules(({ selector, parent }) => {
      if (parent.type === "atrule" && /keyframes$/.test(parent.name)) return;
      for (const name of classesIn(selector)) if (!names.has(name)) unused.add(`${file} .${name}`);
    });
  }
  return [...unused];
}

/** `sources`: path in `apps/web` → text. A test that reads a class keeps nothing. */
export function unusedCss(sources) {
  const app = new Map([...sources].filter(([file]) => !/\.(?:test|spec|testing)\.|^(?:test|e2e)\//.test(file)));
  return [...unusedClasses(app), ...unusedTokens(app)].sort();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const unused = unusedCss(webSources());
  for (const name of unused) console.log(`apps/web/${name}`);
  console.log(unused.length ? `${unused.length} style names nothing reads. Delete each, or use it.` : "Every style name is read.");
  process.exitCode = unused.length ? 1 : 0;
}
