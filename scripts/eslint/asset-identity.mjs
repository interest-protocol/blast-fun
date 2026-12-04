// AGENTS.md: "Hard-coding an asset ID, symbol or address to special-case one asset is a
// lint failure in blast-fun, not a matter of taste." Fix the shared path instead, so the
// fix reaches every asset that uses it and works for new assets from their existing data.
//
// The first version of this check only saw an inline literal next to the operator
// (`coinType === "0x…"`). This codebase never writes that: it names a constant first and
// compares the constant, so the check matched nothing real. It now resolves the constants.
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
// A name bound to one or more on-chain identities, however the value is assembled.
// The literal must BE the value, not merely appear somewhere to the right of it:
// `const x = lookup("0x…")` binds a function result, not an identity.
const BINDS_IDENTITY = new RegExp(
  `(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*(?::[^=]+)?=\\s*`
  + `(?:\\[\\s*|new Set\\(\\[\\s*)?["'\`]${OBJECT_ID}`,
);
const NAMED_IDENTITY = /^(?:[A-Z][A-Z0-9]*_)*[A-Z0-9]*COIN_TYPES?$/;
const COMPARE = /[=!]==?|\.(?:includes|has|startsWith|endsWith|match|test)\s*\(|\bcase\s/;
const SYMBOL_FIELD = /\b(symbol|ticker)\b/;
// The symbol has to sit against the operator that tests it. A quoted word elsewhere on
// the same line ("buy", "Sell") is not a symbol branch.
const SYMBOL_BRANCH = new RegExp(
  '\\b(?:symbol|ticker)\\b[^\\n;=]{0,50}?'
  + '(?:[=!]==?\\s*|\\.(?:includes|has|startsWith|endsWith)\\s*\\(\\s*|\\bcase\\s+)'
  + '["\'`]([A-Z][A-Z0-9_]{1,15})["\'`]'
  + '|["\'`]([A-Z][A-Z0-9_]{1,15})["\'`]\\s*[=!]==?[^\\n;=]{0,50}?\\b(?:symbol|ticker)\\b',
  'g',
);

const COMMENT = /^\s*(\/\/|\/\*|\*)/;

/**
 * Every constant in the tree that holds a coin type or object id, and the files that
 * declare it. The files matter because an exemption is granted to a NAME: a generic one
 * such as `COIN_TYPE` is declared in three places today, so a fourth file could declare
 * `const COIN_TYPE = "0x…"` and compare against it under cover of the exemption. Pinning
 * the declaring files makes that new declaration fail the ledger test by name.
 */
export function identityDeclarations() {
  const where = new Map();
  const note = (name, file) => where.set(name, (where.get(name) ?? new Set()).add(file));
  for (const file of sourceFiles()) {
    const text = readFileSync(join(ROOT, file), 'utf8');
    for (const line of text.split('\n')) {
      const bound = BINDS_IDENTITY.exec(line);
      if (bound && /^[A-Z][A-Z0-9_]*$/.test(bound[1])) note(bound[1], file);
      const declared = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(line);
      if (declared && NAMED_IDENTITY.test(declared[1])) note(declared[1], file);
    }
  }
  return new Map([...where].map(([name, files]) => [name, [...files].sort()]));
}

/** Every constant in the tree that holds a coin type or object id. */
export function identityConstants() {
  return new Set(identityDeclarations().keys());
}

/**
 * Lines that decide something from one asset's identity.
 * `allowed` holds the names and symbols a branch may legitimately test: the venue's own
 * quote assets, which every price and every trade is denominated in.
 */
/**
 * Whether `name` is an operand of the comparison on this line, rather than a value that
 * merely sits on it: `const picked = enabled ? SPECIAL_COIN_TYPE : other` tests `enabled`.
 */
function participates(line, name) {
  return new RegExp(
    `[=!]==?\\s*${name}\\b`
    + `|\\b${name}\\s*[=!]==?`
    + `|\\.(?:includes|has|startsWith|endsWith|match|test)\\s*\\(\\s*${name}\\b`
    + `|\\b${name}\\s*\\.\\s*(?:includes|has)\\s*\\(`
    + `|\\bcase\\s+${name}\\b`,
  ).test(line);
}

/** What one line decides from an asset's identity, or null if it decides nothing. */
export function identityHit(line, names, allowedSymbols) {
  if (COMMENT.test(line) || !COMPARE.test(line)) return null;
  if (INLINE_OBJECT_ID.test(line)) return 'inline object id';
  const named = [...names].find((name) => participates(line, name));
  if (named) return named;
  if (!SYMBOL_FIELD.test(line)) return null;
  const symbols = [...line.matchAll(SYMBOL_BRANCH)].map(([, a, b]) => a ?? b)
    .filter((symbol) => !allowedSymbols.includes(symbol));
  return symbols.length > 0 ? `symbol ${symbols.join(',')}` : null;
}

export function violations(allowed = { names: [], symbols: [] }) {
  const names = new Set([...identityConstants()].filter((name) => !allowed.names.includes(name)));
  const found = [];
  for (const file of sourceFiles()) {
    const lines = readFileSync(join(ROOT, file), 'utf8').split('\n');
    const hits = lines.map((line) => identityHit(line, names, allowed.symbols));
    for (const [index, line] of lines.entries()) {
      if (hits[index] !== null) {
        found.push(`${file}:${index + 1} ${hits[index]}`);
        continue;
      }
      // A formatter can put the operator and its literal on separate lines, which hid the
      // comparison from a line-at-a-time scan. The window is reported at its first line,
      // and only where neither line reports alone, so one construct is not named twice.
      if (hits[index + 1] !== null && hits[index + 1] !== undefined) continue;
      const wrapped = identityHit(`${line} ${lines[index + 1] ?? ''}`, names, allowed.symbols);
      if (wrapped !== null) found.push(`${file}:${index + 1} ${wrapped} (wrapped)`);
    }
  }
  return found.sort();
}
