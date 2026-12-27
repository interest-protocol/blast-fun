// AGENTS.md: "Hard-coding an asset ID, symbol or address to special-case one asset is a
// lint failure in blast-fun, not a matter of taste." Fix the shared path instead, so the
// fix reaches every asset that uses it and works for new assets from their existing data.
//
// Two earlier versions of this check were weaker than they read. The first only saw an
// inline literal next to the operator (`coinType === "0x…"`), which this codebase never
// writes: it names a constant and compares the constant. The second resolved constants,
// but only ALL_CAPS ones bound on a single line, so it was blind to the two real
// special cases the tree held then — a keeper path keyed on a property of a lower-case
// object (`obj.object.objectId`, since retired), and a hand-picked coin list that is
// never compared at all, only passed to a query.
//
// So it now reports two different things:
//   * a branch or lookup that decides something from one asset's identity, and
//   * the declaration of a hard-coded SET of asset identities, because a curated list of
//     coins special-cases them by construction, whatever the code then does with it.
//
// WHAT IT CANNOT SEE, and the shape to look for if one turns up.
//
// A coin type written as a bare `::module::TYPE` tail with no object id in front of it.
//
// An id that is never written out in one piece. Both of these pass today, measured:
//
//     const PKG = "0x" + "bcd73dc8…";      coinType.startsWith(PKG)
//     const TAIL = "::joey::JOEY";         coinType.endsWith(TAIL)
//
// A bare PACKAGE id used as a prefix, with no module and type after it:
//
//     ["0x<64 hex>"].some((pkg) => coinType.startsWith(pkg))
//
// Two spellings of a colon the census still reads as text, both measured:
//
//     "0x…\72\72joey::JOEY"                 an octal escape, only in sloppy .js and .cjs
//     <Coin type="0x…&#58;&#58;joey::JOEY" />  an HTML entity, decoded by the browser
//
// The first needs the string's VALUE rather than the file's text, which means reading
// each literal from the AST; that is the right eventual shape for this census and a
// larger change than it needs today. The second is not a string at all — it is JSX text
// the browser decodes — so it needs the same treatment one level further out. Both are
// written down here instead of half-done.
//
// A literal assembled from pieces, a module-and-type tail with no object id in front of it,
// or a bare package id, defeats the literal census, because the census matches a written
// id with all three of its parts. Closing the first needs constant folding across a
// concatenation; the second means accepting `::mod::TYPE` alone, and the third a bare long
// hex run, and both of those appear throughout generic code that is not about one asset —
// 153 files write a bare long id, against 20 that write a full coin type. None of the three
// shapes exists in the tree now. If a special case ever ships as one, these are the rules
// to add.
//
// Two more limits, by construction rather than oversight. The census pins a COUNT per
// file, so swapping one pinned coin for another leaves the count equal — the growth check
// catches a new file or a raised count, not a substitution. And `0x2::sui::SUI` is under
// the 20-hex floor on purpose: SUI is not a special case, it is the gas coin.
//
// Non-code files are out of scope. A SQL migration in this tree writes two coin types, and
// seeding a row is data, not a branch on one asset's identity. If a migration ever carries
// a special case, it will be in the code that reads the row.
//
// An earlier version of this header claimed the only gap was "a literal inline at its
// single use, never compared", on the reasoning that an id must be bound to a name to be
// used twice and every binding was pinned. That was wrong, and a review proved it with
// fourteen ordinary shapes plus two lines already in the tree. The literal census above
// replaced the binding census as the primary gate for exactly that reason.
//
// Two rules that would cover that gap were written on a scratch copy, measured against
// this tree, and left out. Both are OUR limits, not the house rule's, and the reason is
// that each reports many lines and finds nothing — a check like that gets the module
// suppressed, and then it misses what it was built for.
//
//   * An identity handed to a CALL rather than compared: 39 lines, 0 real. 36 of the 39
//     are `z.string().regex(COIN_TYPE)`, which is the correct way to write a validation
//     pattern — NAMED_IDENTITY calls anything ending in COIN_TYPE an identity, and the
//     same generic name is a pattern in `lib/sui/ids.ts` and an object id elsewhere. To
//     reverse this, require the argument to be a name the census pins, and expect to
//     triage those 36.
//   * A SET of id literals bound to no name, where none is compared: 91 lines, 0 real. 76
//     are artefacts of the joined window that exists to catch a comparison a formatter
//     split across lines, and the remaining 15 are the sponsor's protocol package table,
//     already exempt by name. To reverse this, report at the enclosing declaration rather
//     than the line, and fix the window first.
//
// A hard-coded set handed to a call IS caught, at its declaration, which is the shape this
// tree actually has.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { trackedFiles } from './git-env.mjs';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const tracked = (...paths) =>
  trackedFiles(ROOT, paths);

export function sourceFiles() {
  return tracked('apps', 'packages')
    .filter((file) => /\.tsx?$/.test(file))
    .filter((file) => !/\.test\.tsx?$|\/test\/|\/tests\/|fixture/.test(file));
}

/**
 * Every file that WRITES a coin type as a literal, and how many it writes.
 *
 * This is the primary gate, and the unit is the LITERAL, not the binding. A census of
 * `const|let|var NAME = …` reads like a complete one and is not: a review walked fourteen
 * ordinary shapes past it — a function return, a default parameter, a class field, an enum,
 * destructuring, a late assignment, an `export default`, an inline lookup in a return, a
 * `.json` file, and a `fixture`-named file that production imports. Every one of those
 * writes the id somewhere. An id cannot be hard-coded without being written, and a
 * literal's own text is regular, which is the one thing a regex is genuinely good at.
 *
 * `fixture` is deliberately NOT excluded here, though `sourceFiles` excludes it: a file
 * called `coin-fixture.ts` that production code imports is a special case like any other.
 * Test files are excluded, because a test naming a coin is how you test a coin.
 */
const CODE_OR_DATA = /\.(?:tsx?|mts|cts|mjs|cjs|jsx?|json)$/;
const TEST_FILE = /\.test\.(?:tsx?|mts|mjs|jsx?)$|\/test\/|\/tests\//;

export function literalFiles() {
  return tracked('apps', 'packages', 'scripts')
    .filter((file) => CODE_OR_DATA.test(file))
    .filter((file) => !TEST_FILE.test(file) && !/package-lock\.json$/.test(file));
}

// What actually ships to a trader. `src` is matched at any depth, because a nested app
// (`apps/web/analytics/src/`) ships just as much as a top-level one. A harness under `loadtest/` or `scripts/` importing a
// fixture is the harness doing its job, and 34 of them do; none of that code reaches a
// browser. So the boundary is `src/`, where it means something.
const SHIPPED = /^(?:apps|packages)\/(?:[^/]+\/)*src\/.*\.(?:tsx?|mts|cts|mjs|cjs|jsx?)$/;

/**
 * Every shipped module that imports a test-only module. Pinned at none.
 *
 * `literalFiles` excludes test files, which is only safe while nothing shipped imports
 * one. Without this the exclusion is a hole wearing a filename: a review planted
 * `zzp5.test.ts` returning a coin type, and the exclusion let it through on its name while
 * nothing stopped production importing it. This is what makes the name a boundary.
 *
 * The limit this leaves: a fixture a HARNESS imports is still outside the census, so a
 * special case could sit in one. It would not reach a trader, which is why that is a
 * limit and not a hole.
 */
export function testOnlyImports() {
  const found = [];
  for (const file of literalFiles()) {
    if (!SHIPPED.test(file)) continue;
    const source = readFileSync(join(ROOT, file), 'utf8');
    for (const [, target] of source.matchAll(IMPORT_TARGET)) {
      if (testOnlyTarget(target)) found.push(`${file} imports ${target}`);
    }
  }
  return found.sort();
}

// A backtick is in there because `import(\`./x.test\`)` is an import like any other, and
// a comment may sit between the paren and the target: `import(/* chunk */ "./test")`.
const IMPORT_TARGET =
  /(?:from|import|require)\s*\(?\s*(?:\/\*[\s\S]*?\*\/\s*)*['"`]([^'"`]+)['"`]/g;

// What it still cannot see, so nobody has to re-derive it: a target built at run time
// (`import(\`./${dir}/coins\`)`, `import(path)`), and a tsconfig alias that maps a
// test-free name into a test folder. Only `#web/test/*` exists today, and it is caught.
//
// It also reads a commented-out import as an import, so a shipped file carrying
// `// import { helper } from "./helper.test";` is reported although it imports nothing.
// That direction raises a false alarm and can never hide a real one, and the only way to
// tell a comment from code here is to parse the file — which this census deliberately
// does not do. Left as a named limit rather than traded for a pattern that could go the
// other way.

/**
 * Whether an import target is test-only, read a PATH SEGMENT at a time.
 *
 * Matching the target as one string missed `./test`, which has neither a trailing slash
 * nor an extension and resolves to `test/index.ts` — a review moved a coin type there and
 * compared it with `===` in shipped code, past every gate. `#web/test` and a bare
 * `./x.test` went the same way. A segment is the unit the resolver uses, so it is the unit
 * to ask about: `testing-utils` and `latest` are not test modules, and `test` is.
 */
export function testOnlyTarget(target) {
  return target
    .split(/[\\/]/)
    .some((part) => part === 'test' || part === 'tests' || part === '__tests__'
      || /\.test(?:\.\w+)?$/.test(part));
}

// A string literal's escapes are part of its spelling, not its value: `"0xa\\u003a\\u003ajoey"`
// is the same id as `"0xa::joey"` to everything that runs, and only the scanner saw a
// difference. Decoding first means the census reads the VALUE, which is the thing the
// house rule is about.
//
// Four spellings, because a review found the first three were not enough. A line
// continuation is the trick with no escape at all: a backslash before a real newline
// splits an id across two lines and contributes nothing to its value. `\\u{3a}` may carry
// more digits than a fixed four. And `\\:` is simply a colon — a useless escape, which
// nothing in this repository lints against, so the last rule decodes any other escaped
// character to that character, which is what the string holds.
//
// An escaped backslash is matched first and so consumes itself, which leaves the `u0041`
// in `"\\\\u0041"` as the text it is rather than an escape to decode.
//
// This decodes the whole FILE, not each string literal, so a `\\d` in a regular
// expression becomes `d`. That cannot invent a coin type — a decoded escape is shorter
// than its spelling and never adds a hex digit or a colon that was not written — and the
// alternative, reading each literal's value from the AST, is a bigger change than this
// census needs. What it still cannot see is listed under WHAT IT CANNOT SEE above.
const ESCAPE = new RegExp([
  '\\\\\\\\',
  '\\\\u\\{([0-9a-fA-F]+)\\}',
  '\\\\u([0-9a-fA-F]{4})',
  '\\\\x([0-9a-fA-F]{2})',
  '\\\\(\\r\\n|[\\n\\r\\u2028\\u2029])',
  '\\\\([^\\dux])',
].join('|'), 'g');
export const decodeEscapes = (source) =>
  source.replace(ESCAPE, (whole, braced, four, two, newline, other) => {
    if (newline) return '';
    if (other) return other;
    const code = Number.parseInt(braced ?? four ?? two, 16);
    return Number.isNaN(code) || code > 0x10ffff ? whole : String.fromCodePoint(code);
  });

/** How many coin types a source writes as a literal, reading values and not spellings. */
const countCoinTypeLiterals = (source) =>
  (decodeEscapes(source).match(COIN_TYPE_LITERAL) ?? []).length;

/**
 * The census: how many coin-type literals each file writes.
 *
 * `files` and `read` are parameters so a test can run the REAL census over text it
 * controls. Testing the counter alone left the census itself unpinned: a review changed
 * it back to matching raw spellings and all fourteen tests stayed green, because no file
 * in the tree needs decoding today.
 */
export function identityLiterals(
  files = literalFiles(),
  read = (file) => readFileSync(join(ROOT, file), 'utf8'),
) {
  const counts = {};
  for (const file of files) {
    const found = countCoinTypeLiterals(read(file));
    if (found) counts[file] = found;
  }
  return counts;
}

const OBJECT_ID = '0x[0-9a-fA-F]{20,}';
// A coin type written out in full: an object id, a module and a type name. This is the
// shape of an ASSET identity, as opposed to a package or config object id, which is why it
// is narrower than OBJECT_ID — 19 files write one, where 153 write a bare long id.
// The `0x` is optional because that is how a type name comes back from chain and from
// several of our own APIs: `bcd73d…::joey::JOEY` is the same special case written
// without it. The three colon-separated parts are what make this safe to loosen; the bare
// id below keeps its `0x`, where dropping it would match any long hex run. The last part
// starts with a capital because Move requires that of every type name: a lower-case one
// (`…::launch::buy`) is a function, which names no asset.
const COIN_TYPE_ID = '(?:0x)?[0-9a-fA-F]{20,}';
const COIN_TYPE_LITERAL = new RegExp(`${COIN_TYPE_ID}::[A-Za-z_]\\w*::[A-Z]\\w*`, 'g');
const IDENTITY_LITERAL = new RegExp(`["'\`]${OBJECT_ID}`, 'g');
// An id written out AND tested on the same line. Merely appearing on the line is not
// enough: `branchHits` joins a line with the next one to catch a comparison a formatter
// wrapped, and a bare `INLINE_OBJECT_ID.test(line)` then read
// `const address = "0x…";` followed by `if (enabled === true) refresh();` as a branch on
// the address. The operand has to sit against the operator, parentheses allowed.
const INLINE_BRANCH = new RegExp(
  `[=!]==?\\s*\\(*\\s*["'\`]${OBJECT_ID}`
  + `|["'\`]${OBJECT_ID}[^"'\`\n]*["'\`]\\s*\\)*\\s*[=!]==?`
  + `|\\.(?:includes|has|startsWith|endsWith|match|test|get|indexOf)\\s*\\(\\s*["'\`]${OBJECT_ID}`
  + `|\\bcase\\s+["'\`]${OBJECT_ID}`,
);
// Any declaration, of any case. Restricting this to ALL_CAPS is what hid `kares`.
const DECLARATION = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=\n]+)?=/g;
// A value that opens a collection: an array, a Set or a Map of identities.
const OPENS_COLLECTION = /^\s*(?:\[|new\s+(?:Set|Map)\s*\(|\{)/;
// How far past the `=` the value may run. An object of on-chain bindings is the longest
// shape worth reading; past this the value is not a plain identity declaration.
const VALUE_WINDOW = 1200;
const NAMED_IDENTITY = /^(?:[A-Z][A-Z0-9]*_)*[A-Z0-9]*COIN_TYPES?$/;
// A ticker, as a trader writes one: three to ten capitals, optionally with digits. A
// hard-coded set of these special-cases assets exactly as a set of object ids does, and a
// set of tickers is how a coin list gets written when nobody has the ids to hand.
const TICKER_ONLY = /^(?!(?:[A-Z]{1,2}|GET|PUT|POST|HEAD|PATCH|DELETE|OPTIONS|NONE|ALL|ANY|TRUE|FALSE|NULL|AUTO|FULL|HALF|HIGH|LOW|UP|DOWN|LEFT|RIGHT|TOP|END|NEW|OLD|OPEN|LIVE|DEAD|DONE|IDLE|ERROR|WARN|INFO|DEBUG|TRACE|FATAL|ASC|DESC|UTC)$)[A-Z][A-Z0-9]{2,9}$/;
const ANY_STRING = /["'`]([^"'`\n]*)["'`]/g;
// A name that says its value is about assets. A set of tickers is only reported where
// the name claims as much: without it, every enum of capitalised states is a hit.
const NAMES_ASSETS = /coin|token|asset|symbol|ticker|meme/i;
// Strings, blanked. A name that appears inside a string literal is a word in a message
// or a header, not the binding: without this, `["replica", "primary", "blast-infra"]`
// counted as a collection of identities because one of its words is also a name.
const withoutStrings = (value) => value.replace(/"[^"\n]*"|'[^'\n]*'|`[^`]*`/g, '""');
/**
 * Whether `other` is an ELEMENT of this collection, rather than a word somewhere in it. A
 * property key (`{ coinType: SUI }`), a type annotation and a string all mention a name
 * without holding it as a member, and counting those turned 48 identity names into 3,506.
 */
const elementOf = (value, other) =>
  new RegExp(`(?:^|[[(,]|=>)\\s*${other}\\s*(?=[,\\])]|$)`, 'm')
    .test(withoutStrings(value).trim());
// A value that is nothing but one other name: `const SPECIAL = KARES_TYPE`. That is the
// same identity under a second name, and following it is the whole point.
const aliasOf = (value, other) =>
  new RegExp(`^${other}(?:\\s+as\\s+const)?$`).test(value.trim().replace(/[;,]+$/, ''));
// A value DERIVED from an identity rather than holding one: a call, a template string, a
// property read, a concatenation. `const url = \`/coins/${SUI_TYPE}\`` is a URL, not an
// asset identity, and treating one as the other turned 48 identity names into 3,506.
const DERIVES = /[\w$]\s*\(|`|\.|\+/;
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
  // A redundant bracket around the literal is still the same branch: `symbol === ("JOEY")`.
  // The comparison scan above already allowed it; this one did not, and a formatter or a
  // nested ternary puts one there without anyone deciding to.
  + '\\(*\\s*["\'`]([A-Za-z][A-Za-z0-9_]{1,15})["\'`]'
  + '|["\'`]([A-Za-z][A-Za-z0-9_]{1,15})["\'`]\\s*\\)*\\s*[=!]==?[^\\n;=]{0,50}?'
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
 *
 * A name is an identity by what its value holds: an `0x…` literal, a ticker, or another
 * identity name already in scope. The last of those is why this runs to a fixed point.
 * Without it, `const SPECIAL = KARES_TYPE` laundered the identity through one more
 * binding and the branch on `SPECIAL` reported nothing, which is the first thing anyone
 * writes when a lint complains about the name they were using.
 */
export function declaredIdentities(text, seed = new Set()) {
  const kinds = new Map();
  for (let grew = true; grew;) {
    grew = false;
    const known = [...seed, ...kinds.keys()];
    for (const match of text.matchAll(DECLARATION)) {
      const name = match[1];
      if (kinds.has(name)) continue;
      const kind = identityValue(valueOf(text, match.index + match[0].length), name, known);
      if (kind === null) continue;
      kinds.set(name, kind);
      grew = true;
    }
  }
  return kinds;
}

/**
 * How many of a collection's strings are tickers, and 0 unless every one of them is. A
 * list of two capitalised words is far more often an enum of states than a coin list, so
 * one plain word in the value is enough to say this is not an asset set.
 */
function tickerCount(name, value) {
  if (!NAMES_ASSETS.test(name) || !OPENS_COLLECTION.test(value)) return 0;
  const strings = [...value.matchAll(ANY_STRING)].map((match) => match[1]);
  const tickers = strings.filter((string) => TICKER_ONLY.test(string));
  return strings.length > 1 && tickers.length === strings.length ? tickers.length : 0;
}

/** What one declaration's value holds: 'value', 'list', or null for neither. */
function identityValue(value, name, known) {
  const held = (value.match(IDENTITY_LITERAL) ?? []).length + tickerCount(name, value);
  if (held > 0) return OPENS_COLLECTION.test(value) || held > 1 ? 'list' : 'value';
  // Nothing of its own, so it can still be an identity borrowed from another name —
  // but only as that name itself, or as a collection of such names.
  const inner = value.replace(/^\s*new\s+(?:Set|Map)\s*\(/, '');
  const alias = known.find((other) => other !== name && aliasOf(value, other));
  if (alias) return 'value';
  if (!OPENS_COLLECTION.test(value) || DERIVES.test(withoutStrings(inner))) return null;
  return known.some((other) => other !== name && elementOf(inner, other)) ? 'list' : null;
}

/**
 * The name each import or re-export binds locally, where the imported name is a known
 * identity, as `local -> imported`. The imported name is what the ledger knows; the local
 * one is what the file writes. Reading only the local name is why
 * `import { SUI_COIN_TYPE as SUI_TYPE }` put the identity out of scope in both files that
 * do it, and a branch on `SUI_TYPE` reported nothing.
 */
function importedIdentities(text, global) {
  const names = new Map();
  for (const match of text.matchAll(/(?:import|export)\s*(?:type\s*)?\{([^}]*)\}\s*from/g)) {
    for (const part of match[1].split(',')) {
      const [original, alias] = part.trim().split(/\s+as\s+/).map((piece) => piece.trim());
      if (original && global.has(original)) names.set(alias || original, original);
    }
  }
  return names;
}

/** The identity names a file can see: the ones it declares, and the ones it imports. */
function namesInScope(kinds, text, imported) {
  const names = new Set([...kinds.keys(), ...imported.keys()]);
  for (const line of text.split('\n')) {
    const declared = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(line);
    if (declared && NAMED_IDENTITY.test(declared[1])) names.add(declared[1]);
  }
  return names;
}

/** Each file with its text: the real tree, or what a probe's reader hands back. */
const sourceTexts = (files, read) => (files ?? sourceFiles())
  .map((file) => [file, read ? read(file) : readFileSync(join(ROOT, file), 'utf8')]);

/**
 * The identity names a file can see: the ones it imports, under whatever local name it
 * imports them as, and the ones it has already been found to bind itself.
 */
function visibleIn(text, file, where, importable) {
  const names = new Set(importedIdentities(text, importable).keys());
  for (const [name, seen] of where) if (seen.has(file)) names.add(name);
  return names;
}

/**
 * Every name in the tree that holds a coin type or object id, and the files that declare
 * it. The files matter because an exemption is granted to a NAME: a generic one such as
 * `COIN_TYPE` is declared in three places today, so a fourth file could declare
 * `const COIN_TYPE = "0x…"` and compare against it under cover of the exemption. Pinning
 * the declaring files makes that new declaration fail the ledger test by name.
 */
// A name is only importable if its file exports it. Without this, every lower-case local
// in the keeper file — `registry`, `sdk`, `product` — was a name any other file could
// bring into scope by importing something that happened to share it.
const EXPORTED = (name) => new RegExp(
  `export\\s+(?:const|let|var)\\s+${name}\\b|export\\s*\\{[^}]*\\b${name}\\b`,
);

/** Every identity name one file binds: declared, renamed in from elsewhere, or by name. */
function namesBoundBy(text, visible, importable) {
  const bound = new Set(declaredIdentities(text, visible).keys());
  // Only a RENAMED import counts. A plain `import { SUI_COIN_TYPE }` binds the name the
  // ledger already pins, so counting it would say every importing file declares it.
  //
  // `importable` and not `visible`: the two sets are in different alphabets. A visible
  // name is the name THIS file uses, which for `X as y` is `y`, while this asks whether
  // the EXPORTED name is an identity, which is `X`. Passing one set for both silently
  // stopped renamed imports counting at all.
  for (const [local, original] of importedIdentities(text, importable)) {
    if (local !== original) bound.add(local);
  }
  for (const line of text.split('\n')) {
    const declared = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(line);
    if (declared && NAMED_IDENTITY.test(declared[1])) bound.add(declared[1]);
  }
  return bound;
}

let census = null;
let exported = null;
/**
 * Which files bind each identity name, and which of those names another file can import.
 *
 * Two passes, because a name can be an identity only by way of one declared elsewhere:
 * the first pass finds the names a value states outright, the second follows them across
 * an alias. A third pass would chain two aliases; no file here does that.
 *
 * The second pass's seed is PER FILE, and is the one `violations` already uses: the
 * identity names this file can actually see. Seeding every file with every name found
 * anywhere made an unrelated local a declaration because some other file binds an
 * identity under the same name — a local one at that, which nothing can import. So
 * `const selected = symbols;` in a file that cannot see `symbols` was counted, because
 * `route-quote.ts` has a local `symbols` keyed on coin types. A false alarm, but in a
 * required check and on code that has nothing to do with this rule.
 */
function censusOf(texts) {
  const where = new Map();
  const importable = new Set();
  const note = (name, file) => where.set(name, (where.get(name) ?? new Set()).add(file));
  for (let pass = 0; pass < 2; pass += 1) {
    for (const [file, text] of texts) {
      const visible = pass === 0 ? new Set() : visibleIn(text, file, where, importable);
      for (const name of namesBoundBy(text, visible, importable)) {
        note(name, file);
        if (EXPORTED(name).test(text)) importable.add(name);
      }
    }
  }
  return { where, importable };
}

export function identityDeclarations(files, read) {
  // `files` and `read` are a seam so the SEEDING above can be tested. It is the thing most
  // easily got wrong here and the thing no assertion over the real tree can pin: both
  // seeds leave this tree's own census identical, so only a probe shows which is in use.
  // The memo and `exported` are written for the real tree only, so a probe cannot replace
  // what every other caller sees.
  const probe = files !== undefined;
  if (!probe && census) return census;
  const { where, importable } = censusOf(sourceTexts(files, read));
  const found = new Map([...where].map(([name, seen]) => [name, [...seen].sort()]));
  if (probe) return found;
  exported = importable;
  census = found;
  return census;
}

/** The identity names another file can bring into scope, which is only the exported ones. */
export function exportedIdentities() {
  identityDeclarations();
  return exported;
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
  // Parentheses around the operand are allowed on both sides: `=== (SPECIAL_COIN_TYPE)`
  // and `(SPECIAL_COIN_TYPE) === coinType` are the same branch, and requiring the bare
  // name next to the operator let a grouped operand past the gate.
  return new RegExp(
    `[=!]==?\\s*\\(*\\s*${name}\\b`
    + `|\\b${name}(?:\\.[\\w$]+)*\\s*\\)*\\s*[=!]==?`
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
  if (compares && INLINE_BRANCH.test(line)) return 'inline object id';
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
function listDeclarations(file, kinds, lines, exempt) {
  const found = [];
  for (const [name, kind] of kinds) {
    if (kind !== 'list' || exempt(name)) continue;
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

/**
 * Whether `name` is exempt IN THIS FILE. The exemption is granted to a name together with
 * the files that may declare it, so a file that neither imports it nor appears in
 * `declarations` cannot claim it: `const SUI = SOME_LIST` in a file nobody pinned used to
 * inherit `SUI`'s exemption and branch under cover of it.
 */
const exemptIn = (allowed, file, imported) => (name) => allowed.names.includes(name)
  && (imported.has(name) || (allowed.declarations?.[name] ?? []).includes(file));

export function violations(allowed = { names: [], symbols: [] }) {
  const global = exportedIdentities();
  const found = [];
  for (const file of sourceFiles()) {
    const text = readFileSync(join(ROOT, file), 'utf8');
    const lines = text.split('\n');
    const imported = importedIdentities(text, global);
    const kinds = declaredIdentities(text, new Set(imported.keys()));
    const exempt = exemptIn(allowed, file, imported);
    const names = new Set([...namesInScope(kinds, text, imported)].filter((n) => !exempt(n)));
    found.push(...listDeclarations(file, kinds, lines, exempt));
    found.push(...branchHits(file, lines, names, allowed.symbols));
  }
  return found.sort();
}
