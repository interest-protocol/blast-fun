import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeStructTag } from '@mysten/sui/utils';
import { readFileSync } from 'node:fs';
import { SUI_COIN_TYPE, SUI_USDT_COIN_TYPE, USDC_COIN_TYPE } from '../packages/core/src/lib/sui/coin-types.ts';
import { CORE_COINS } from '../packages/core/src/modules/social/portfolio/core-coins.ts';
import { CREATE_QUOTES } from '../packages/core/src/modules/social/contracts/create.ts';
import draft from '../packages/core/src/modules/social/contracts/schemas/create-draft.schema.json' with { type: 'json' };
import response from '../packages/core/src/modules/social/contracts/schemas/create-draft-response.schema.json' with { type: 'json' };
import ledger from './eslint/asset-identity-legacy.json' with { type: 'json' };
import { decodeEscapes, declaredIdentities, exportedIdentities, identityConstants, identityDeclarations, identityLiterals, identityHit, sourceFiles, testOnlyImports, violations } from './eslint/asset-identity.mjs';

const allowed = {
  names: ledger.quoteAndProtocol,
  symbols: ledger.quoteSymbols,
  // The files each exempt name was granted for. An exemption is scoped to them and to
  // whoever imports the name, so an unpinned local cannot claim it.
  declarations: ledger.quoteDeclarations,
};

// A ledger entry reads `path:line subject`. Matching on the line number too made the gate
// fail whenever anything above the line moved, on pull requests that had nothing to do
// with it, so an entry is matched by its file and subject and the line is kept only so a
// reader can find it. Both lists are capped and tiny, which is what makes that safe.
const withoutLine = (entry) => entry.replace(/:\d+ /, ' ');

// How many hits the ledger allows for each file and subject. A Set here was a hole: the
// line is dropped before matching, so a SECOND comparison against the same subject in an
// already ledgered file matched the existing entry and was exempt too — a new special case
// for free, with the ledger's length and its ceiling unchanged. Counting is what keeps the
// line-number leniency from becoming a subject-level licence.
const unaccounted = (hits, ...lists) => {
  const permitted = new Map();
  for (const entry of lists.flat()) {
    const key = withoutLine(entry);
    permitted.set(key, (permitted.get(key) ?? 0) + 1);
  }
  const used = new Map();
  return hits.filter((hit) => {
    const key = withoutLine(hit);
    const count = (used.get(key) ?? 0) + 1;
    used.set(key, count);
    return count > (permitted.get(key) ?? 0);
  });
};

test('no branch is decided by one asset’s identity', () => {
  // What the counting is for, asserted where it can fail: the real tree holds no repeated
  // subject today, so only these three lines show which rule is in force.
  assert.deepEqual(unaccounted(['a.ts:9 kares'], ['a.ts:1 kares']), [],
    'a ledgered comparison may move down the file');
  assert.deepEqual(unaccounted(['a.ts:1 kares', 'a.ts:9 kares'], ['a.ts:1 kares']),
    ['a.ts:9 kares'],
    'but a second comparison against the same subject is not covered by the first entry');
  assert.deepEqual(unaccounted(['b.ts:1 kares'], ['a.ts:1 kares']), ['b.ts:1 kares'],
    'and an entry is scoped to its file');

  const unledgered = unaccounted(violations(allowed),
    ledger.comparisons, ledger.quoteSchemas, ledger.assetRegistries);
  assert.equal(unledgered.length, 0,
    'a branch keyed to one asset. Fix the shared path so the fix reaches every asset and\n'
    + 'works for new ones from their existing data:\n  ' + unledgered.join('\n  '));
});

test('the lint reads real files, so it cannot pass by scanning nothing', () => {
  const files = sourceFiles();
  assert.ok(files.length > 1000, `only ${files.length} source files found; the pathspec is wrong`);
  assert.ok(files.includes('apps/web/src/modules/launchpad-coin/share.ts'));
  // apps/workers and apps/backend-api are in scope too, not just the web app.
  assert.ok(files.some((file) => file.startsWith('apps/workers/')), 'workers are not scanned');
  assert.ok(files.some((file) => file.startsWith('apps/backend-api/')), 'backend-api is not scanned');
});

test('it resolves constants, which is how this codebase writes an identity branch', () => {
  const constants = identityConstants();
  for (const name of ['SUI_COIN_TYPE', 'USDC_COIN_TYPE', 'TEST_SUI_COIN_TYPES']) {
    assert.ok(constants.has(name), `${name} was not recognised as an identity constant`);
  }
  // A lower-case local bound to a coin type is an identity too. Requiring ALL_CAPS here
  // is exactly what once hid a keeper path keyed on `kares.object.objectId`.
  assert.ok(constants.has('builtInLogos'), 'a lower-case local bound to a coin type was missed');
  // An identity copied to a second name is the same identity. `CREATE_QUOTE_TYPE` is
  // written `= USDC_COIN_TYPE`, and before this the branches on it reported nothing.
  assert.ok(constants.has('CREATE_QUOTE_TYPE'), 'an identity copied to a second name was missed');
  // A renamed import binds it under a new name. Two files write
  // `import { SUI_COIN_TYPE as SUI_TYPE }` and then compare against `SUI_TYPE`; reading
  // only the local name of an import put the identity out of scope in both.
  assert.ok(constants.has('SUI_TYPE'), 'an identity imported under an alias was missed');

  // A name another file cannot import is not a name another file can branch on. Every
  // lower-case local was once importable, so any file that imported something with the
  // same name got an identity into scope under that name.
  const importable = exportedIdentities();
  assert.ok(importable.has('SUI_COIN_TYPE'), 'an exported identity must stay importable');
  assert.ok(!importable.has('builtInLogos'), 'an unexported local must not be importable');
});

test('every file that writes a coin type as a literal is accounted for', () => {
  // THE primary gate, and the one the other two lean on. A census of `const NAME = …`
  // reads like a complete one and is not: a review walked fourteen ordinary shapes past it
  // — a function return, a default parameter, a class field, an enum, destructuring, a
  // late assignment, an `export default`, an inline lookup, a `.json` file, and a
  // fixture-named file production imports. The tree disproved the claim without a probe:
  // `social/create/chain.ts:119` holds an id in a `return [ … ]` and no name binds it.
  //
  // The unit here is the LITERAL. An id cannot be hard-coded without being written, and no
  // wrapper, return or property can write one without this seeing it.
  const counts = identityLiterals();
  // These generated enums must mirror the registry exactly. Count all literals
  // in each file as well, so no other field can add an asset-specific rule.
  const quotes = CREATE_QUOTES.map((quote) => quote.quote_type);
  assert.deepEqual(draft.properties.quote_type.enum, quotes);
  assert.deepEqual(response.properties.quotes.items.enum, quotes);
  // Only the catalog's own coinType fields may declare identities here.
  // Match their values against the exported rows, then count the entire file
  // as well so a hard-coded branch or a duplicate cannot hide in this list.
  const catalog = 'packages/core/src/modules/social/portfolio/core-coins.ts';
  const imported = new Set([SUI_COIN_TYPE, SUI_USDT_COIN_TYPE, USDC_COIN_TYPE]);
  const types = CORE_COINS.map((coin) => coin.coinType);
  assert.deepEqual(types, types.map((type) => normalizeStructTag(type)), 'catalog types must be canonical');
  assert.equal(new Set(types).size, types.length, 'duplicate catalog coin type');
  const declared = types.filter((type) => !imported.has(type));
  const source = readFileSync(new URL('../' + catalog, import.meta.url), 'utf8');
  assert.deepEqual([...source.matchAll(/\bcoinType:\s*"([^"]+)"/g)].map((match) => match[1]).sort(), declared.sort());
  const pinned = {
    ...ledger.identityLiterals,
    [catalog]: declared.length,
    'packages/core/src/modules/social/contracts/schemas/create-draft.schema.json': quotes.length,
    'packages/core/src/modules/social/contracts/schemas/create-draft-response.schema.json': quotes.length,
  };
  const grew = Object.entries(counts)
    .filter(([file, found]) => found > (pinned[file] ?? 0))
    .map(([file, found]) => `${file}: ${found} coin-type literals, ${pinned[file] ?? 0} allowed`);
  assert.deepEqual(grew, [],
    'a file writes more coin-type literals than it is allowed. Read the identity from the\n'
    + 'asset\u2019s own data instead of writing it down; never hard-code one to special-case a\n'
    + `coin:\n  ${grew.join('\n  ')}`);

  const fixed = Object.entries(pinned)
    .filter(([file, allowed]) => (counts[file] ?? 0) < allowed)
    .map(([file, allowed]) => `${file}: ${allowed} allowed, ${counts[file] ?? 0} left`);
  assert.deepEqual(fixed, [],
    `lower these in asset-identity-legacy.json; the ledger only shrinks:\n  ${fixed.join('\n  ')}`);

  const total = Object.values(pinned).reduce((sum, count) => sum + count, 0);
  assert.ok(total <= CEILING.identityLiterals,
    `${total} literals ledgered, over the ceiling of ${CEILING.identityLiterals}`);
  // It cannot pass by scanning nothing.
  assert.ok(Object.keys(counts).length >= 15, 'the literal scan read almost no files');
});

// The census counts an id's VALUE, not the way it is spelled, and a review found the
// first version of this test pinned only the counter beside it — the census itself went
// on passing with the decoding taken back out, because no file in the tree needs it
// today. So the REAL census runs here, over text the test controls.
//
// Four spellings carry the same id past a scan that reads text: `:` for a colon,
// `\u{3a}` with any number of digits, `\x3a`, and `\:`, which is just a colon written
// with a useless escape. A backslash before a real newline is the trick with no escape at
// all. All five are the census's business, because it is the pin the other two asset
// checks lean on.
test('the census counts a coin type however its spelling is broken up', () => {
  const id = '0xbcd73d4ca2e1b0c9f3e5a7d8';
  const census = (source) => identityLiterals(['probe.ts'], () => source);
  const counted = (source) => census(source)['probe.ts'] ?? 0;

  assert.equal(counted(`const t = "${id}::joey::JOEY";`), 1, 'the plain shape must count');
  for (const [name, colon] of [
    ['a four-digit escape', '\\u003a'],
    ['a braced escape', '\\u{3a}'],
    ['a braced escape with leading zeroes', '\\u{000003a}'],
    // No digit limit: JavaScript allows any number of leading zeroes, and a cap of
    // eight let a ninth digit walk straight past the census.
    ['a braced escape with nine digits', '\\u{00000003a}'],
    ['a braced escape with twenty digits', '\\u{000000000000000003a}'],
    ['a hex escape', '\\x3a'],
    ['a useless escape', '\\:'],
  ]) {
    assert.equal(counted(`const t = "${id}${colon}${colon}joey::JOEY";`), 1,
      `${name} is still a colon`);
  }

  // Every line terminator JavaScript ends a line on, since a scan that knows only \n is
  // a scan with three ways past it.
  for (const newline of ['\n', '\r\n', '\r', '\u2028', '\u2029']) {
    const split = `const t = "${id.slice(0, 14)}\\${newline}${id.slice(14)}::joey::JOEY";`;
    assert.equal(counted(split), 1,
      `an id split by a line continuation must count (${JSON.stringify(newline)})`);
  }

  // An escaped backslash is a backslash, so what follows it is text, not an escape.
  // Asserted on the decoded text and not on a count, because a count cannot tell "left
  // alone" from "rewritten into something that holds no id either".
  const literalBackslash = 'const s = "a\\\\u0041";';
  assert.equal(decodeEscapes(literalBackslash), literalBackslash);
  // ...and a code point past the last one there is stays as written.
  assert.equal(decodeEscapes('const s = "\\u{110000}";'), 'const s = "\\u{110000}";');

  // The census reports a file only when it finds something, and reads what it is given.
  assert.deepEqual(census('const s = "nothing here";'), {});
  assert.deepEqual(census(`const a = "${id}::joey::JOEY";\nconst b = "${id}::kares::KARES";`),
    { 'probe.ts': 2 });
});

// The census excludes test files on their name, which is only a boundary while nothing
// shipped imports one. A review planted a `.test.ts` holding a coin type and found that
// nothing stopped production importing it, so the name alone was never the boundary it
// read as.
test('the census seeds each file with the names that file can see', () => {
  // Neither seed changes this tree's own census, so no assertion over the tree can say
  // which one is in use — only a probe can. Hence the seam, and hence this test.
  //
  // Seeding every file with every name found anywhere made an unrelated local a
  // declaration because some other file binds an identity under the same name, and a
  // LOCAL one at that, which nothing can import: `route-quote.ts` has a `symbols` keyed
  // on coin types, so `const selected = symbols;` anywhere in the tree was counted.
  const id = '0xbcd73d4ca2e1b0c9f3e5a7d8b6f4e2c1a0d9e8f7';
  const text = {
    'owner.ts': `const symbols = new Map([\n  ["${id}::joey::JOEY", "JOEY"],\n`
      + `  ["${id}::kares::KARES", "KARES"],\n]);\nvoid symbols;\n`,
    'innocent.ts': 'export function keep(symbols) {\n  const selected = symbols;\n'
      + '  return selected;\n}\n',
    // The other half of the seed, which is in a different alphabet: what a file can see is
    // the name IT uses, while whether an import is an identity is asked of the EXPORTED
    // name. Passing one set for both stops a renamed import counting at all.
    'shared.ts': `export const JOEY_COIN_TYPE = "${id}::joey::JOEY";\n`,
    'renamer.ts': 'import { JOEY_COIN_TYPE as JOEY_TYPE } from "./shared";\nvoid JOEY_TYPE;\n',
    // And the third part of the seed: what a file bound ITSELF. `PAIR_COIN_TYPE` is an
    // identity by its NAME, not by its value, so the first pass cannot resolve `copy`
    // from it — only the second, seeded with this file's own bindings, can.
    'pinned.ts': 'const PAIR_COIN_TYPE = resolvePair();\nconst copy = PAIR_COIN_TYPE;\nvoid copy;\n',
  };
  const census = identityDeclarations(Object.keys(text), (file) => text[file]);
  assert.deepEqual(census.get('symbols'), ['owner.ts'], 'the file that binds it declares it');
  assert.equal(census.get('selected'), undefined,
    'a file that cannot see the name does not declare an identity by using it');
  assert.deepEqual(census.get('JOEY_TYPE'), ['renamer.ts'],
    'a renamed import is a new name for an identity, so the renaming file declares it');
  assert.deepEqual(census.get('copy'), ['pinned.ts'],
    'a file can alias an identity it bound itself, which only the second pass resolves');
  // The probe must not become what every other caller sees.
  assert.ok(identityDeclarations().size > 40, 'the real census is still the memoised one');
});

test('nothing that ships imports a test-only module', () => {
  const found = testOnlyImports();
  assert.deepEqual(found, [],
    'a shipped module imports test-only code, so the literal census cannot see what it\n'
    + `holds. Move what it needs into the module it belongs in:\n  ${found.join('\n  ')}`);
});

test('every name in the tree that holds an asset id is accounted for', () => {
  // The primary gate, and the one that does not depend on guessing how a value is
  // wrapped. The rule is about HARD-CODING an id, and an id can only be hard-coded where
  // a literal is written, so every such place is listed here with the file that writes
  // it. A new one fails until someone adds it and says why — whatever wrapper it sits in,
  // and whatever the code later does with it, including handing it to a call.
  //
  // Three rounds of review got past the branch detection by adding one more binding:
  // first a property of a lower-case object, then an alias, then `Object.freeze([...])`.
  // None of them could get past this, because none of them can invent an id.
  const census = [...identityDeclarations()]
    .flatMap(([name, files]) => files.map((file) => `${file} ${name}`)).sort();
  const added = census.filter((entry) => !ledger.identityDeclarations.includes(entry));
  assert.deepEqual(added, [],
    'a new hard-coded asset id, address or coin type. Fix the shared path so it reaches\n'
    + 'every asset from its existing data; if it is the venue\u2019s own quote or a protocol\n'
    + 'address, add it to identityDeclarations with the reason in the commit:\n  '
    + added.join('\n  '));
  const gone = ledger.identityDeclarations.filter((entry) => !census.includes(entry));
  assert.deepEqual(gone, [],
    `removed already: take these out of identityDeclarations:\n  ${gone.join('\n  ')}`);
});

test('a branch must test the identity, not merely mention it', () => {
  const names = ['SPECIAL_COIN_TYPE'];
  const hit = (line, symbols = []) => identityHit(line, names, symbols);

  // Real branches, which must keep being caught.
  assert.ok(hit('if (coinType === SPECIAL_COIN_TYPE) boost();'));
  assert.ok(hit('if (SPECIAL_COIN_TYPE === coinType) boost();'));
  assert.ok(hit('if (list.includes(SPECIAL_COIN_TYPE)) boost();'));
  assert.ok(hit('if (coin.symbol === "WIF") boost();'));
  assert.ok(hit('if ("WIF" === coin.symbol) boost();'));
  // A comparison a formatter wrapped: violations() joins the pair before this runs.
  assert.ok(hit('if (coin.symbol === "WIF") boost();'), 'the joined window must still match');

  // Not identity branches. Each of these failed the check before.
  assert.equal(hit('const symbol = status === "READY" ? coin.symbol : "";'), null,
    'a status comparison beside a symbol field is not a symbol branch');
  assert.equal(hit('const selected = enabled === true ? SPECIAL_COIN_TYPE : otherType;'), null,
    'the constant must be an operand, not just present on the line');
  assert.equal(hit('const label = status === "READY" ? "Ready" : "Waiting";'), null);
  // An approved quote symbol stays allowed.
  assert.equal(hit('if (coin.symbol === "SUI") price();', ['SUI']), null);

  // An id written out and tested on the spot is a branch; parentheses change nothing.
  assert.ok(hit('if (coinType === "0x12345678901234567890::joey::JOEY") boost();'));
  assert.ok(hit('if (coinType === (SPECIAL_COIN_TYPE)) boost();'), 'a grouped operand is one');
  assert.ok(hit('if ((SPECIAL_COIN_TYPE) === coinType) boost();'), 'on either side');
  // An id that only SITS on the joined window is not. This exact pair was reported: the
  // window gave the check an id from one statement and a comparison from the next.
  assert.equal(hit('const address = "0x12345678901234567890"; if (enabled === true) go();'), null,
    'an id must participate in the comparison, not merely share a line with one');
});

test('the shapes a special case is actually written in', () => {
  // Every one of these passed the previous version of the check. They are the evasions a
  // reviewer constructed against it, and each is a line someone would plausibly write.
  const ID = '0xbcd73dc8d774982c2da4e07cd1c6803ec29e128821d1ade9e9a7ce4975b44944::joey::JOEY';

  // An identity bound to a property of a lower-case object: the keeper path's shape.
  const asObject = `const joey = { object: { objectId: "${ID}" } };`;
  assert.ok(declaredIdentities(asObject).has('joey'), 'an object binding was missed');
  assert.ok(identityHit('if (sale.objectId === joey.object.objectId) migrate();', ['joey'], []),
    'a branch on a property path was missed');

  // A collection, however it is written, and a lookup into one.
  for (const value of [`["${ID}"]`, `new Set(["${ID}"])`, `{ "${ID}": "/share/joey.jpg" }`]) {
    assert.equal(declaredIdentities(`const PICKED = ${value};`).get('PICKED'), 'list',
      `a collection written as ${value.slice(0, 12)}… was not read as a list`);
  }
  for (const line of ['if (PICKED.has(coin.coinType)) square();',
    'const override = PICKED[coin.coinType];',
    'const url = PICKED.get(coin.coinType);']) {
    assert.ok(identityHit(line, ['PICKED'], []), `a lookup was missed: ${line}`);
  }

  // A symbol branch with the case folded first, and one on `name` rather than `symbol`.
  assert.ok(identityHit('if (coin.symbol.toLowerCase() === "joey") boost();', [], []),
    'a case-folded symbol branch was missed');
  assert.ok(identityHit('if (coin.name === "JOEY") boost();', [], []),
    'a branch on the coin name was missed');
  // Without the fold, a lower-case literal is a word, not a ticker.
  assert.equal(identityHit('if (coin.symbol === "buy") track();', [], []), null);
  // An approved quote symbol stays allowed, folded or not.
  assert.equal(identityHit('if (coin.symbol.toLowerCase() === "sui") price();', [], ['SUI']), null);

  // One more binding does not launder the identity, which is the first thing anyone
  // writes when a lint complains about the name they were using.
  const chained = `const SPECIAL = "${ID}";\nconst PICKED = SPECIAL;\nconst BOTH = [SPECIAL, PICKED];`;
  assert.equal(declaredIdentities(chained).get('PICKED'), 'value', 'a copy of an identity was missed');
  assert.equal(declaredIdentities(chained).get('BOTH'), 'list', 'a collection of them was missed');
  // A value made FROM an identity is not one. Reading these as identities turned 48
  // identity names into 3,506 and made the check useless.
  const derived = `const SPECIAL = "${ID}";\nconst url = \`/coins/\${SPECIAL}\`;\nconst row = { coinType: SPECIAL };`;
  assert.equal(declaredIdentities(derived).get('url'), undefined, 'a URL is not an identity');
  assert.equal(declaredIdentities(derived).get('row'), undefined, 'a row keyed by one is not one');

  // A hard-coded set of tickers special-cases assets exactly as a set of ids does, and
  // one of the two real sets in this tree carries no id at all.
  assert.equal(declaredIdentities('const SPECIAL_COINS = ["JOEY", "KARES"];').get('SPECIAL_COINS'),
    'list', 'a hard-coded set of tickers was missed');
  // An enum of capitalised states is not one: the name has to claim assets, and one
  // plain word in the list is enough to say this is not a coin list.
  assert.equal(declaredIdentities('const PHASES = ["JOEY", "KARES"];').get('PHASES'), undefined);
  assert.equal(declaredIdentities('const COIN_PHASES = ["LIVE", "ENDED"];').get('COIN_PHASES'), undefined);
});

test('the single-asset special cases are only the one we have accepted', () => {
  // This list was `[]` with a comment saying JOEY's share card had been the last one.
  // That was false: the check could not see either of the two real ones, because one is
  // keyed on an object property and the other is never compared, only passed to a query.
  // Both are recorded here with their reason, and the list is capped so a third cannot be
  // added quietly.
  //
  //  * The KARES keeper path was retired by
  //    https://github.com/interest-protocol/blast-fun/issues/302: that sale is Cancelled
  //    on chain, so its one-sale migration could never run again.
  //  * `HOME_FEATURED_COINS`: Jose's editorial pick for Home's carousel, 2026-12-03.
  const owners = ['featured-coins.ts'];
  for (const entry of ledger.comparisons) {
    assert.ok(owners.some((owner) => entry.includes(owner)),
      `${entry} is a new single-asset special case. Fix the shared path instead.`);
  }
});

test('a coin data registry is not a branch, and stays a short list', () => {
  // Every row of these tables is treated the same way, so they are data, not a special
  // case. They are listed separately from `comparisons` so a reader can tell the two
  // apart, and capped so a code path cannot hide in one. All four entries are the three
  // tables in `core-coins.ts` — the V1 coins, the core coins, and the major pool keys
  // with the one lookup into it — which is what this check pins.
  for (const entry of ledger.assetRegistries) {
    assert.ok(/core-coins\.ts/.test(entry), `${entry} is not one of the coin registries`);
  }
});

test('the quote-symbol exception stays the venue\u2019s own quote assets', () => {
  // Sorting and uniqueness alone would let "WIF" in, and then a branch on WIF passes.
  const APPROVED = ['SUI', 'TEST_SUI', 'TSUI', 'USDC'];
  for (const symbol of ledger.quoteSymbols) {
    assert.ok(APPROVED.includes(symbol),
      `${symbol} is not a quote asset: a branch on it belongs in the shared path`);
  }
  assert.ok(ledger.quoteSymbols.length <= APPROVED.length,
    'the quote-symbol list only shrinks');
});

test('an exemption covers only the declarations it was granted for', () => {
  // The exemption is granted to a name. `COIN_TYPE` is generic and declared in more than
  // one place, so without this a new file could declare `const COIN_TYPE = "0x…"` and
  // branch on it under cover of the exemption. The declaring files are pinned, so a new
  // one fails here by name instead of passing silently.
  const declared = identityDeclarations();
  const unexpected = [];
  for (const [name, files] of Object.entries(ledger.quoteDeclarations)) {
    for (const file of declared.get(name) ?? []) {
      if (!files.includes(file)) unexpected.push(`${file} declares ${name}`);
    }
  }
  assert.deepEqual(unexpected, [],
    'a new declaration of an exempt name. If it holds a quote asset, add the file to\n'
    + 'quoteDeclarations and say why; if it special-cases one asset, fix the shared path:\n  '
    + unexpected.join('\n  '));

  for (const name of Object.keys(ledger.quoteDeclarations)) {
    assert.ok(ledger.quoteAndProtocol.includes(name), `${name} is pinned but not exempt`);
  }
  for (const name of ledger.quoteAndProtocol) {
    assert.ok(Object.hasOwn(ledger.quoteDeclarations, name),
      `${name} is exempt with no pinned declaration; add it to quoteDeclarations`);
  }
});

// Each list's size today. A ledger with no ceiling is not a ratchet: an entry silences a
// NEW violation exactly as easily as it records an old one, which is what made every
// "only shrinks" claim here untrue. Lower a number when entries go; never raise one.
//
// `quoteAndProtocol` is 27 rather than 21 because following an identity through a second
// binding and a renamed import made six more of the venue's own quote assets visible —
// `CREATE_QUOTE_TYPE` is `= USDC_COIN_TYPE`, `SUI_TYPE` is `SUI_COIN_TYPE` under an
// alias. They are the same concession as the twenty-one, not a new one, and the branches
// they cover were always there.
// `quoteSchemas` is 0, not 1. Its single entry was `create.ts:476 inline object id`, and
// it was a false report: the `===` on that line is `new Set(items).size === items.length`,
// a uniqueness refinement, and the coin types beside it are never compared at all. The
// line is 900 characters long, which is the only reason the two met.
const CEILING = {
  identityLiterals: 113,
  identityDeclarations: 55,
  quoteAndProtocol: 27, quoteSymbols: 4, quoteSchemas: 0, assetRegistries: 4, comparisons: 1,
};

test('every ledger entry still applies, and the lists only shrink', () => {
  for (const [key, cap] of Object.entries(CEILING)) {
    // A list is capped by its length; a `{ file: count }` list by the sum of its counts,
    // because that is how many violations it allows.
    const size = Array.isArray(ledger[key])
      ? ledger[key].length
      : Object.values(ledger[key]).reduce((sum, count) => sum + count, 0);
    assert.ok(size <= cap,
      `${key} allows ${size}, over its ceiling of ${cap}. An exception is\n`
      + 'not a parking space: fix the shared path, or argue the ceiling up in review.');
  }
  for (const key of ['identityDeclarations', 'quoteAndProtocol', 'quoteSymbols',
    'quoteSchemas', 'assetRegistries', 'comparisons']) {
    assert.deepEqual(ledger[key], [...ledger[key]].sort(), `keep ${key} sorted`);
    assert.equal(new Set(ledger[key]).size, ledger[key].length, `no duplicates in ${key}`);
  }
  const constants = identityConstants();
  for (const name of ledger.quoteAndProtocol) {
    assert.ok(constants.has(name), `${name} is gone: remove it from quoteAndProtocol`);
  }
  // An exemption that exempts nothing is dead text. Twelve of these names exempted no hit
  // at all, so the list read as a much bigger concession than it was.
  const withoutNames = new Set(violations({ names: [], symbols: ledger.quoteSymbols, declarations: {} })
    .map((hit) => hit.replace(/^\S+\s/, '').replace(/ \(wrapped\)$/, '')));
  for (const name of ledger.quoteAndProtocol) {
    assert.ok(withoutNames.has(name) || withoutNames.has(`identity list ${name}`),
      `${name} exempts nothing today: remove it from quoteAndProtocol and quoteDeclarations`);
  }
  const current = new Set(violations({ names: [], symbols: [] })
    .map((hit) => withoutLine(hit).split(' ')[0]));
  for (const [key, entries] of [['comparisons', ledger.comparisons],
    ['quoteSchemas', ledger.quoteSchemas], ['assetRegistries', ledger.assetRegistries]]) {
    for (const entry of entries) {
      assert.ok(current.has(withoutLine(entry).split(' ')[0]),
        `${entry} no longer matches: remove it from ${key}`);
    }
  }
});
