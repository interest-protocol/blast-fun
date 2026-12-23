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

const parsed = (file, text) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);

/** Each piece of text a script holds, and whether a computed part follows it. Comments are not text. */
function* textsIn(node) {
  if (ts.isStringLiteralLike(node)) yield { node, text: node.text, open: false };
  else if (ts.isTemplateExpression(node)) {
    yield { node, text: node.head.text, open: true };
    for (const { literal } of node.templateSpans) yield { node, text: literal.text, open: !ts.isTemplateTail(literal) };
  }
  for (const child of node.getChildren()) yield* textsIn(child);
}

/** `{ "--x": 1 }` and `style.setProperty("--x", 1)` set a token; they do not read it. */
function setsToken(node) {
  const { parent } = node;
  if (ts.isPropertyAssignment(parent)) return parent.name === node;
  if (ts.isComputedPropertyName(parent)) return true;
  return ts.isCallExpression(parent) && parent.arguments[0] === node && /\.(?:set|remove)Property$/.test(parent.expression.getText());
}

/** The tokens a script reads: `names`, and how a computed one `starts` (`--lp-${tone}`, `"--chart-"`). */
function readByScript(file, text, names, starts) {
  for (const piece of textsIn(parsed(file, text))) {
    if (setsToken(piece.node)) continue;
    for (const { 0: name, index } of piece.text.matchAll(TOKEN)) {
      const after = piece.text.slice(index + name.length);
      if (name.endsWith("-") || (piece.open && after === "")) starts.add(name);
      else if (!/^\s*:/.test(after)) names.add(name);
    }
  }
}

/** Who reads a token: a rule, a query or a script. */
function tokensRead(sources) {
  const names = new Set(), starts = new Set();
  for (const [file, text] of sources) {
    if (CSS.test(file)) {
      const sheet = postcss.parse(text);
      sheet.walkDecls(({ value }) => { for (const [, name] of value.matchAll(/var\(\s*(--[\w-]+)/g)) names.add(name); });
      sheet.walkAtRules(({ params }) => { for (const [name] of params.matchAll(TOKEN)) names.add(name); });
    } else if (/--[a-z]/i.test(text)) readByScript(file, text, names, starts);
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

/**
 * The classes a file asks a module for. `null`: it hands the module on or computes a name, so any class may be read.
 * `mapped`: `scopedCx(styles)` maps plain names to it, so the names are the words this file and its importers say.
 */
function classesAsked(file, text) {
  const source = parsed(file, text);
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
      else if (ts.isCallExpression(parent) && parent.expression.getText() === "scopedCx") asked.mapped = true;
      else asked.names = null;
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return [...modules.values()];
}

/** The local names in a selector; `:global(…)` names another sheet's, and `[data-f$=".bps"]` names none. */
function classesIn(selector) {
  const local = selector.replace(/\[(?:"[^"]*"|'[^']*'|[^\]"'])*\]/g, "").replace(/:global\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g, "");
  return [...local.matchAll(/\.([a-z_][\w-]*)/gi)].map(([, name]) => name);
}

const inMapperCall = (node) => ts.findAncestor(node, (each) => ts.isCallExpression(each) && /cx$/.test(each.expression.getText())) !== undefined;

const namesClasses = (node) => inMapperCall(node) || ts.findAncestor(node, (each) => /class|slots/i.test((ts.isJsxAttribute(each) || ts.isPropertyAssignment(each) || ts.isVariableDeclaration(each)) && each.name.getText())) !== undefined;

const usesMapper = (sources, file, text, mapper) => file === mapper || [...text.matchAll(/from\s*["']([^"']+)["']/g)]
  .some(([, specifier]) => /cx(?:\.ts)?$/.test(specifier) && resolve(sources, file, specifier).includes(mapper));

/**
 * The class words the files that use a `scopedCx` mapper say, and how one computed inside a mapper call starts. A lone
 * word anywhere counts, since a value can reach the mapper (`status ${phase}`); a sentence names no class.
 */
function wordsMapped(sources, mapper) {
  const words = new Set(), starts = new Set();
  for (const [file, text] of sources) {
    if (!/\.tsx?$/.test(file) || !usesMapper(sources, file, text, mapper)) continue;
    for (const piece of textsIn(parsed(file, text))) {
      const said = piece.text.split(/\s+/);
      if (piece.open && inMapperCall(piece.node)) starts.add(said.pop());
      const names = said.length === 1 || namesClasses(piece.node) ? said : [];
      for (const word of names) words.add(word);
    }
  }
  starts.delete("");
  return { has: (name) => words.has(name) || [...starts].some((start) => name.startsWith(start)) };
}

function unusedClasses(sources) {
  const asked = new Map([...sources.keys()].filter((file) => CSS.test(file) && MODULE.test(file)).map((file) => [file, new Set()]));
  const mapped = new Map();
  const ask = (from, specifier, names, mapper = false) => {
    for (const file of resolve(sources, from, specifier)) {
      if (mapper) mapped.set(file, wordsMapped(sources, from));
      if (names === null) asked.delete(file);
      else for (const name of names) asked.get(file)?.add(name);
    }
  };
  for (const [file, text] of sources) {
    if (/\.tsx?$/.test(file) && text.includes(".module.css")) for (const { specifier, names, mapped: mapper } of classesAsked(file, text)) ask(file, specifier, names, mapper);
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
      for (const name of classesIn(selector)) if (!names.has(name) && !mapped.get(file)?.has(name)) unused.add(`${file} .${name}`);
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
