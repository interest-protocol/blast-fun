// AGENTS.md: "Hard-coding an asset ID, symbol or address to special-case one asset is a
// lint failure in blast-fun, not a matter of taste." Fix the shared path instead, so the
// fix reaches every asset that uses it and works for new assets from their existing data.
//
// Two earlier versions of this check were weaker than they read. The first only saw an
// inline literal next to the operator (`coinType === "0x…"`), which this codebase never
// writes: it names a constant and compares the constant. The second resolved constants,
// but only ALL_CAPS ones bound on a single line, so it was blind to the two real
// special cases in the tree — a keeper path keyed on `kares.object.objectId`, where the
// identity is a property of a lower-case object, and a hand-picked coin list that is
// never compared at all, only passed to a query.
//
// So it now reports two different things:
//   * a branch or lookup that decides something from one asset's identity, and
//   * the declaration of a hard-coded SET of asset identities, because a curated list of
//     coins special-cases them by construction, whatever the code then does with it.
//
// What it still cannot see: a coin type written as a bare `::module::TYPE` tail with no
// object id, which would need its own allowance for the venue's own quote assets before
// it could be reported without burying the real hits.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const tracked = (...paths) =>
  execFileSync('git', ['ls-files', '-z', ...paths], { cwd: ROOT, encoding: 'utf8' })
    .split('\0').filter(Boolean);

export function sourceFiles() {
  return tracked('apps', 'packages')
    .filter((file) => /\.tsx?$/.test(file))
    .filter((file) => !/\.test\.tsx?$|\/test\/|\/tests\/|fixture/.test(file));
}

const OBJECT_ID = '0x[0-9a-fA-F]{20,}';
const INLINE_OBJECT_ID = new RegExp(OBJECT_ID);
const IDENTITY_LITERAL = new RegExp(`["'\`]${OBJECT_ID}`, 'g');
// Any declaration, of any case. Restricting this to ALL_CAPS is what hid `kares`.
const DECLARATION = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=\n]+)?=/g;
// A value that opens a collection: an array, a Set or a Map of identities.
const OPENS_COLLECTION = /^\s*(?:\[|new\s+(?:Set|Map)\s*\(|\{)/;
// How far past the `=` the value may run. An object of on-chain bindings is the longest
// shape worth reading; past this the value is not a plain identity declaration.
const VALUE_WINDOW = 1200;
const NAMED_IDENTITY = /^(?:[A-Z][A-Z0-9]*_)*[A-Z0-9]*COIN_TYPES?$/;
const COMPARE = /[=!]==?|\.(?:includes|has|startsWith|endsWith|match|test|get|indexOf)\s*\(|\bcase\s/;
// `OVERRIDES[coin.coinType]` decides from an identity with no operator at all, so the
// comparison gate alone never saw it. It is kept separate from COMPARE because a bare
// index is not a comparison: an array declaration would otherwise report its own literal.
const INDEX_ACCESS = /[\w$]\s*\[/;
const SYMBOL_FIELD = /\b(symbol|ticker)\b|\b(?:coin|asset|token|meme)\.name\b/;
// The symbol has to sit against the operator that tests it. A quoted word elsewhere on
// the same line ("buy", "Sell") is not a symbol branch. `toLowerCase()` is read too,
// because `coin.symbol.toLowerCase() === "joey"` is the same branch in lower case.
const SYMBOL_BRANCH = new RegExp(
  '(?:\\b(?:symbol|ticker)\\b|\\b(?:coin|asset|token|meme)\\.name\\b)[^\\n;=]{0,50}?'
  + '(?:[=!]==?\\s*|\\.(?:includes|has|startsWith|endsWith)\\s*\\(\\s*|\\bcase\\s+)'
  + '["\'`]([A-Za-z][A-Za-z0-9_]{1,15})["\'`]'
  + '|["\'`]([A-Za-z][A-Za-z0-9_]{1,15})["\'`]\\s*[=!]==?[^\\n;=]{0,50}?'
  + '(?:\\b(?:symbol|ticker)\\b|\\b(?:coin|asset|token|meme)\\.name\\b)',
  'g',
);
// A lower-case symbol literal is only a symbol branch when the value was folded first.
const FOLDS_CASE = /\.to(?:Lower|Upper)Case\s*\(\s*\)/;

const COMMENT = /^\s*(\/\/|\/\*|\*)/;

/** The text of a declaration's value, to the end of its statement. */
function valueOf(text, from) {
  const rest = text.slice(from, from + VALUE_WINDOW);
  const end = rest.search(/;\s*$|\n\s*(?:const|let|var|export|function|type|interface)\b/m);
  return end === -1 ? rest : rest.slice(0, end);
}

/**
 * Every declaration in one file that binds an on-chain identity, as
 * `name -> 'value' | 'list'`. `list` means the value holds a collection of identities, or
 * more than one of them: that is a hard-coded set of assets, and reportable on its own.
 */
export function declaredIdentities(text) {
  const kinds = new Map();
  for (const match of text.matchAll(DECLARATION)) {
    const value = valueOf(text, match.index + match[0].length);
    const literals = value.match(IDENTITY_LITERAL);
    if (!literals) continue;
    const collection = OPENS_COLLECTION.test(value) || literals.length > 1;
    kinds.set(match[1], collection ? 'list' : 'value');
  }
  return kinds;
}

/** The identity names a file can see: the ones it declares, and the ones it imports. */
function namesInScope(text, global) {
  const names = new Set(declaredIdentities(text).keys());
  for (const match of text.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from/g)) {
    for (const part of match[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop();
      if (name && global.has(name)) names.add(name);
    }
  }
  for (const line of text.split('\n')) {
    const declared = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(line);
    if (declared && NAMED_IDENTITY.test(declared[1])) names.add(declared[1]);
  }
  return names;
}

/**
 * Every name in the tree that holds a coin type or object id, and the files that declare
 * it. The files matter because an exemption is granted to a NAME: a generic one such as
 * `COIN_TYPE` is declared in three places today, so a fourth file could declare
 * `const COIN_TYPE = "0x…"` and compare against it under cover of the exemption. Pinning
 * the declaring files makes that new declaration fail the ledger test by name.
 */
export function identityDeclarations() {
  const where = new Map();
  const note = (name, file) => where.set(name, (where.get(name) ?? new Set()).add(file));
  for (const file of sourceFiles()) {
    const text = readFileSync(join(ROOT, file), 'utf8');
    for (const name of declaredIdentities(text).keys()) note(name, file);
    for (const line of text.split('\n')) {
      const declared = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(line);
      if (declared && NAMED_IDENTITY.test(declared[1])) note(declared[1], file);
    }
  }
  return new Map([...where].map(([name, files]) => [name, [...files].sort()]));
}

/** Every name in the tree that holds a coin type or object id. */
export function identityConstants() {
  return new Set(identityDeclarations().keys());
}

/**
 * Whether `name` is an operand of the comparison on this line, rather than a value that
 * merely sits on it: `const picked = enabled ? SPECIAL_COIN_TYPE : other` tests `enabled`.
 * A property path counts: `kares.object.objectId` is still a branch on `kares`.
 */
function participates(line, name) {
  return new RegExp(
    `[=!]==?\\s*${name}\\b`
    + `|\\b${name}(?:\\.[\\w$]+)*\\s*[=!]==?`
    + `|\\.(?:includes|has|startsWith|endsWith|match|test|get|indexOf)\\s*\\(\\s*${name}\\b`
    + `|\\b${name}\\s*\\.\\s*(?:includes|has|get|indexOf)\\s*\\(`
    // A runtime lookup, not a TypeScript indexed-access type: `typeof CORE_COINS[number]`
    // reads a row's type and decides nothing.
    + `|(?<!typeof\\s)\\b${name}\\s*\\[(?!number\\]|string\\])`
    + `|\\bcase\\s+${name}\\b`,
  ).test(line);
}

/** What one line decides from an asset's identity, or null if it decides nothing. */
export function identityHit(line, names, allowedSymbols) {
  if (COMMENT.test(line)) return null;
  const compares = COMPARE.test(line);
  if (!compares && !INDEX_ACCESS.test(line)) return null;
  if (compares && INLINE_OBJECT_ID.test(line)) return 'inline object id';
  const named = [...names].find((name) => participates(line, name));
  if (named) return named;
  if (!compares || !SYMBOL_FIELD.test(line)) return null;
  const symbols = [...line.matchAll(SYMBOL_BRANCH)].map(([, a, b]) => a ?? b)
    .filter((symbol) => symbol === symbol.toUpperCase() || FOLDS_CASE.test(line))
    .filter((symbol) => !allowedSymbols.includes(symbol.toUpperCase()));
  return symbols.length > 0 ? `symbol ${symbols.join(',')}` : null;
}

/**
 * Each hard-coded SET of asset identities a file declares, reported at its declaration.
 * This needs no comparison to be a special case: a curated coin list is one by
 * construction, and the one in this tree is never compared, only passed to a query.
 */
function listDeclarations(file, text, lines, allowedNames) {
  const found = [];
  for (const [name, kind] of declaredIdentities(text)) {
    if (kind !== 'list' || allowedNames.includes(name)) continue;
    // The declaration's own line, not the first mention: an import of a package whose
    // name contains the constant's would otherwise be reported instead.
    const at = lines.findIndex((line) =>
      new RegExp(`\\b(?:const|let|var)\\s+${name}\\b`).test(line));
    found.push(`${file}:${at + 1} identity list ${name}`);
  }
  return found;
}

/** Each line of a file that decides something from an asset's identity. */
function branchHits(file, lines, names, allowedSymbols) {
  const found = [];
  const hits = lines.map((line) => identityHit(line, names, allowedSymbols));
  for (const [index, line] of lines.entries()) {
    if (hits[index] !== null) {
      found.push(`${file}:${index + 1} ${hits[index]}`);
      continue;
    }
    // A formatter can put the operator and its literal on separate lines, which hid the
    // comparison from a line-at-a-time scan. The window is reported at its first line,
    // and only where neither line reports alone, so one construct is not named twice.
    if (hits[index + 1] !== null && hits[index + 1] !== undefined) continue;
    const wrapped = identityHit(`${line} ${lines[index + 1] ?? ''}`, names, allowedSymbols);
    if (wrapped !== null) found.push(`${file}:${index + 1} ${wrapped} (wrapped)`);
  }
  return found;
}

export function violations(allowed = { names: [], symbols: [] }) {
  const global = identityConstants();
  const found = [];
  for (const file of sourceFiles()) {
    const text = readFileSync(join(ROOT, file), 'utf8');
    const lines = text.split('\n');
    const names = new Set([...namesInScope(text, global)]
      .filter((name) => !allowed.names.includes(name)));
    found.push(...listDeclarations(file, text, lines, allowed.names));
    found.push(...branchHits(file, lines, names, allowed.symbols));
  }
  return found.sort();
}
