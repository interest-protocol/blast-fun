import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { trackedFiles } from './eslint/git-env.mjs';
import ledger from './eslint/docs-unreachable-ledger.json' with { type: 'json' };

// A document an agent cannot reach is a document an agent will not read. It still rots,
// and a stale spec teaches the next agent something false. Reachable means: a root
// instruction file or a tracked source file names it, or a chain of links leads to it.
//
// Roots are the files something other than a link brings to an agent: the instruction
// files, the top-level README, every SKILL.md (a skill is entered through the Skill tool)
// and the pull request template, which GitHub and agents both reach by convention.
// A destination may hold balanced brackets (CommonMark 6.3) — `docs/plan(v2).md` — and
// stopping at the first `)` read it as `docs/plan(v2`, so the real file was never checked
// and a broken link went unseen. An angle-bracketed destination is taken whole, since
// that is what the brackets are for.
// The closing `)` is required, because `[a](docs/x.md` with none is not a link at all
// (CommonMark 6.3) and asking for a file nobody linked to is a false alarm on prose that
// merely looks like a link. Requiring it also made this stricter than CommonMark in three
// places, and a review found all three: every one turned a false alarm into a silent
// miss, which is the worse half of the trade in a check for broken links.
//
// So the parts a link is made of are spelled out. A title may be quoted either way or
// parenthesised, may hold an escaped delimiter, and may sit on the line after the
// destination. Link TEXT may hold one level of brackets, which is how an image link
// `[![badge](a.svg)](b.md)` is written — and the text is captured so its own links are
// read too, since matching the outer link consumes the inner one.
// What these patterns still get wrong, named rather than left to be discovered. This is a
// guard re-reading somebody else's grammar, which is the thing this pull request is about,
// and no Markdown parser is installed to hand the question to.
//
// Reads a link where CommonMark has none, which raises a false alarm and never hides one:
// inside a code span (`` `[a](docs/x.md)` ``), inside an indented code block, and inside a
// fence that is itself inside a blockquote or indented under a list item — the fence line
// carries its container's prefix, so this walker does not see it as a fence.
//
// Misses a link CommonMark has, which is the direction that can hide a broken link or
// make a reachable document look like an orphan: a fence line inside an HTML comment,
// which opens a block that nothing closes and drops every link after it
// (`<!--\n```\n-->\n\n[b](docs/real.md)\n` reads as none); three levels of balanced
// parentheses; a `>` inside an unbracketed destination; a shortcut reference followed by a
// colon in prose; and a definition that interrupts a paragraph — which CommonMark says is
// not a definition at all, so the prose line reserves the label and the real definition
// below it is dropped.
//
// Each needs block-level or inline parsing to settle, not another pattern. The fix is to
// take the question to a CommonMark parser and delete all of this; parked with that said.
//
// Two that WERE on that list are refused instead of missed. An escaped bracket in link
// text (`[a \] b](x.md)`) and an escaped parenthesis in a destination
// (`[Guide](docs/missing\(v2.md)`) both stopped the pattern early and left the target
// unchecked — a broken link reading as no link at all. Rather than read escapes, which is
// the parser's job, a document that contains one is refused: see "a document this scan
// cannot read" below. That is the move available wherever this cannot read the grammar —
// answer loudly instead of quietly — and it is why the list above is shorter than the
// review's.
const QUOTED = String.raw`"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|\((?:[^()\\]|\\[\s\S])*\)`;
const TEXT = String.raw`(?<text>(?:[^\[\]]|\[[^\[\]]*\])*)`;
const DEST = String.raw`(?:<(?<angle>[^>]*)>|(?<plain>(?:[^()\s>]|\([^()\s]*\))+))`;
const LINK = new RegExp(String.raw`\[${TEXT}\]\(\s*${DEST}(?:\s+(?:${QUOTED}))?\s*\)`, 'g');

/** Every inline link's destination, including those inside another link's text. */
function inlineLinks(markdown) {
  const found = [];
  for (const { groups } of markdown.matchAll(LINK)) {
    found.push(groups.angle ?? groups.plain);
    if (groups.text.includes('](')) found.push(...inlineLinks(groups.text));
  }
  return found;
}

// A fenced block is an example, not a link. Scanning it reported the paths inside our own
// documentation of these very patterns, and let a definition written in an example reserve
// a real label.
//
// One regular expression could not do this, and the one that tried got four things wrong
// at once. `[\s\S]*?` between the fences stopped at the end of the FIRST content line,
// because `$` under the `m` flag is an end of line and not an end of document — so the
// closing fence matched again as a new opener and swallowed the line after it. A two-line
// example was read as links; a real link on the line right after a fence was dropped; a
// definition inside a two-line fence reserved its label, which is the exact harm the
// paragraph above says this prevents. And a closing fence has to use the OPENING
// character, be at least as long, and carry no info string (CommonMark 4.5), so a
// ```` fence holding a ``` line ended early.
//
// A tab is not indentation here: it is four columns, so a tab-indented fence opens an
// indented code block instead (CommonMark 2.2). Its content is code either way, and
// reading it can only raise a false alarm — never hide a link — so the stricter reading
// is the safe one.
//
// Two more came out of the next review, and both were this walker reading a fence where
// CommonMark has none, or none where it has one. A BACKTICK fence's info string may not
// hold a backtick (CommonMark 4.5): ``` ```x``` ``` is a code span in a paragraph, and
// opening a fence on it swallowed the rest of the document and flipped every later fence,
// so real links went unchecked. A tilde fence has no such rule. And a document with CRLF
// line endings kept its `\r`, which `.` does not match and `$` without the `m` flag does
// not allow, so NO fence was recognised anywhere in it: a fenced example was read as
// links, and a fenced definition reserved its label and dropped the real one below it.
const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
/** The fence a line opens, or null. A backtick fence's info string may hold no backtick. */
const opens = (fence) => (fence && !(fence[1].startsWith('`') && fence[2].includes('`'))
  ? fence[1] : null);
/** Whether a fence line closes `open`: same character, as long, and no info string. */
const closes = (fence, open) => Boolean(fence) && fence[1][0] === open[0]
  && fence[1].length >= open.length && fence[2].trim() === '';

function withoutFences(markdown) {
  const kept = [];
  let open = null;
  // Split on either ending, so a CRLF document is read like any other.
  for (const line of markdown.split(/\r?\n/)) {
    const fence = FENCE_LINE.exec(line);
    // Blanked rather than dropped, so a line number in this text is the line number in
    // the file. Nothing here reports one, but a reader comparing the two should not have
    // to count fences to do it.
    if (open !== null) {
      if (closes(fence, open)) open = null;
      kept.push('');
      continue;
    }
    open = opens(fence);
    kept.push(open === null ? line : '');
  }
  return kept.join('\n');
}
// Reference-style links, whose target sits in a definition line of its own:
//   [Guide][guide]
//   [guide]: docs/new-guide.md
// Without these a document reached only by reference looked unreachable and needed a
// ledger entry it had not earned. The LABEL is captured as well as the target, because a
// definition on its own renders nothing: `[unused]: docs/orphan.md` with no `[unused]`
// anywhere would otherwise make an orphan look reachable and let it out of the ledger.
// The destination may sit on the line after the label (CommonMark 4.7), and a definition
// written that way matched nothing, so a document reached only through it looked
// unreachable and wanted a ledger entry it had not earned.
// The line must END after the destination and its optional title. Anything else is
// ordinary prose that merely starts like a definition (CommonMark 4.7) — and accepting
// it did real harm, because the FIRST definition of a label is the one that renders: a
// sentence beginning `[guide]: see below` reserved the label, so the genuine
// `[guide]: docs/guide.md` underneath it was dropped and its link went unchecked.
// Up to three SPACES of indentation, and not a tab: a tab is four columns, so a
// tab-indented line is indented code and not a definition at all (CommonMark 2.2, 4.4).
// Reading one as a definition is the direction that does harm — it reserves the label, and
// the real definition under it is then dropped and its link goes unchecked.
//
// The destination itself is DEST, the same shape an inline link's is: CommonMark has one
// grammar for both. Spelling out a looser one here (`<?[^>\s]+>?`) got the angle form
// wrong in the way the brackets exist for — `[guide]: <docs/a b.md>` matched nothing, so
// a document reached only through it looked unreachable.
const LINK_DEFINITION = new RegExp(
  String.raw`^ {0,3}\[(?<label>[^\]]+)\]:[ \t]*(?:\r?\n[ \t]*)?${DEST}(?:[ \t]+(?:${QUOTED}))?[ \t]*$`,
  'gm');
// A label in use: a full reference (`[Guide][guide]`), a collapsed one (`[guide][]`) or a
// shortcut (`[guide]`). The lookahead keeps an inline link's text and a definition's own
// label out: those are followed by `(` or `:`.
const REFERENCE_USE = /\[([^\]]*)\]\[([^\]]*)\]|\[([^\]]+)\](?![([:])/g;
// Labels match case-insensitively, with runs of whitespace collapsed (CommonMark 4.7).
const label = (text) => text.trim().replace(/\s+/g, ' ').toLowerCase();
// The ledger names every orphan, so counting it as a mention would make this check
// vacuous: each ledgered file would look reachable through the ledger itself.
const LEDGER_PATH = 'scripts/eslint/docs-unreachable-ledger.json';
// What the ledger holds today. Lower it when entries go; never raise it quietly.
const CEILING = 79;

// Anchored on the repo, not the shell's directory: run from apps/web, a check that
// resolves paths against the working directory scans nothing and passes.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const tracked = trackedFiles(ROOT);
const docs = tracked.filter((file) => file.endsWith('.md'));

function read(file) {
  try {
    return readFileSync(join(ROOT, file), 'utf8');
  } catch {
    return '';
  }
}

const isRoot = (file) => /(^|\/)(AGENTS|CLAUDE)\.md$/.test(file)
  || /(^|\/)SKILL\.md$/.test(file)
  || file === 'README.md'
  || file === '.github/pull_request_template.md';

// A mention is a whole path, not a substring of one. `text.includes(doc)` counted
// `old/docs/plan.md` as a mention of `docs/plan.md`, which made an orphan look reachable
// and let it out of the ledger — the direction that hides work rather than inventing it.
// So the text is read as path-shaped tokens and each token is compared whole, with a
// leading `./` dropped because that is the same path written differently.
//
// The token ends where the path does. The lookahead has to let a sentence's full stop
// through — most mentions in this repo are prose, `See docs/plan.md.` — while still
// refusing a longer path: a `.` counts as part of the token only when a path character
// follows it, so `docs/plan.md.bak` yields no token at all and names nothing. `/` and `~`
// are refused for the same reason a letter is: `docs/plan.md/notes.txt` is a path under a
// directory that happens to be named like the document, and `docs/plan.md~` is an editor's
// backup of it. Both were counted as mentions until two reviews found them independently,
// and both let an orphan out of the ledger — the direction that hides work.
//
// The LOOKBEHIND is for cost, and the cost was quadratic without it: `[\w./-]*` had to
// retry from every position inside a run of path characters, measured at 1.1s for a 20,000
// character run and 64.8s for 160,000. No tracked file holds a run over 2,000 today, so the
// scan took 3 seconds and nothing looked wrong — one committed fixture holding a long hex
// or base64 blob would have stalled the gate. Anchored, a million characters take 12ms.
//
// What it cannot see, and the direction matters: a path holding a character outside the
// class — `docs/café.md`, `app/(group)/x.md`, `app/my plan.md` — yields only a tail token,
// so a source naming it outright does not count and the document stays in the ledger until
// it is linked. That fails closed. Zero tracked documents have such a path today, and this
// commit's own `-z` fix is what makes one listable in the first place.
const PATH_TOKEN = /(?<![\w./-])[\w./-]*\.md(?![\w/~-]|\.[\w-])/g;

/** Every document path a text names, as whole paths. */
function mentionedPaths(text) {
  return new Set([...text.matchAll(PATH_TOKEN)].map(([token]) => token.replace(/^\.\//, '')));
}

/**
 * Which of `candidates` a text names.
 *
 * One function, called by the scan below and by the test that pins it, so that loosening
 * the comparison back to a substring fails that test instead of only changing the scan.
 * It takes the whole candidate list rather than one document because the text is
 * tokenised once per file here; asking document by document re-read every source file
 * once per document, which took this scan from seconds to minutes.
 */
function namesDocs(text, candidates) {
  const mentioned = mentionedPaths(text);
  return candidates.filter((doc) => mentioned.has(doc));
}

/**
 * Documents named outright by a tracked source file, CI job or package manifest.
 *
 * The three arguments are a seam, and they are here because the fixture below was not
 * enough: it pinned `namesDocs`, so loosening the comparison INSIDE that function was a
 * red test, while reverting this call site to `text.includes(doc)` — the exact line the
 * review flagged — left all eight tests green. On today's tree the two answers differ by
 * one document, and it is a root, so nothing failed. A pin on a function is not a pin on
 * its caller.
 */
function namedBySource(candidates = docs, sources = sourceFiles(), readText = read) {
  const named = [];
  for (const file of sources) {
    const text = readText(file);
    if (!text) continue;
    named.push(...namesDocs(text, candidates));
  }
  return named;
}

// The ledger names every orphan, so it is not a source: counting it would make each
// ledgered document look reachable through the ledger itself.
const sourceFiles = () =>
  tracked.filter((file) => !file.endsWith('.md') && file !== LEDGER_PATH);

/** Every reference label this document actually uses. */
function usedLabels(text) {
  const used = new Set();
  for (const [, inner, full, shortcut] of text.matchAll(REFERENCE_USE)) {
    // A collapsed reference has an empty second pair, so its label is the text itself.
    const name = full === undefined ? shortcut : (full || inner);
    if (name) used.add(label(name));
  }
  return used;
}

/** The documents one document links to. */
/**
 * Every destination a document links to: its inline links, and the definitions it uses.
 *
 * Takes the text rather than a path so the two patterns above can be tested on the
 * shapes they are meant to read, which is the only way to show either one still works.
 */
function linkDestinations(markdown) {
  const text = withoutFences(markdown);
  const used = usedLabels(text);
  // Where a label is defined twice, the FIRST definition is the one that renders
  // (CommonMark 4.7). Taking both counted a target the document does not actually reach,
  // which could let an orphan out of the ledger.
  const first = new Map();
  for (const { groups } of text.matchAll(LINK_DEFINITION)) {
    const key = label(groups.label);
    if (!first.has(key)) first.set(key, groups.angle ?? groups.plain);
  }
  const definitions = [...first]
    .filter(([key]) => used.has(key))
    .map(([, target]) => target);
  return [...inlineLinks(text), ...definitions];
}

function documentLinks(file) {
  const base = dirname(file);
  const targets = [];
  const text = read(file);
  for (const raw of linkDestinations(text)) {
    const link = raw.split('#')[0].trim();
    // `http-cache.md` is a file, not a URL: test for a scheme, not a prefix.
    if (!link || /^[a-z][a-z0-9+.-]*:/i.test(link) || link.startsWith('//')) continue;
    // A root-absolute link is reported, not resolved. GitHub's renderer does read
    // `/docs/x.md` from the repository root, so this is our rule and not CommonMark's: an
    // agent, an editor and every local tool read it as the filesystem root, and this check
    // exists for the agent. It is kept here, rather than dropped, so it is reported with
    // what to write instead.
    targets.push({ link, target: normalize(join(base, link.replace(/^\//, ''))), rooted: link.startsWith('/') });
  }
  return targets;
}

/** The documents one document links to. */
function linksFrom(file) {
  return documentLinks(file)
    .filter(({ target }) => docs.includes(target))
    .map(({ target }) => target);
}

/**
 * Which of `candidates` the scan can get to, over a tree the caller supplies.
 *
 * The tree is a parameter for one reason: the fixture below and the check above have to
 * run the SAME function, or the fixture pins a copy. Pinning `namedBySource` alone left
 * its one production caller free to scan however it liked, and on this tree the two
 * answers differ only by a path that starts with `old/`.
 */
function walk(candidates, sources, readText, links) {
  const seen = new Set();
  const queue = [...candidates.filter(isRoot), ...namedBySource(candidates, sources, readText)];
  while (queue.length) {
    const current = queue.pop();
    if (seen.has(current)) continue;
    seen.add(current);
    queue.push(...links(current));
  }
  return seen;
}

let cached;
function reachable() {
  cached ??= walk(docs, sourceFiles(), read, linksFrom);
  return cached;
}

test('every document is reachable, or ledgered while it waits to be linked or deleted', () => {
  const seen = reachable();
  const orphans = docs.filter((file) => !seen.has(file) && !ledger.includes(file));
  assert.deepEqual(orphans, [],
    'unreachable document(s). Link them from a README or AGENTS.md, or delete them:\n  '
    + orphans.join('\n  '));
});

// The two escape cases above are the ones a review would not let go, and rightly: they are
// in the direction that hides a broken link. `[Guide](docs/missing\(v2.md)` is a link to a
// file that does not exist, and the destination pattern stops at the escaped bracket, so
// the target never gets asked about. Reading escapes properly is the parser's job, so
// instead of reading them this refuses to answer: an escaped bracket or parenthesis
// anywhere in a document's prose means this scan cannot be trusted about that document, and
// it says so instead of passing it. Zero tracked documents contain one, so the cost of the
// rule is nothing until somebody writes one — and then they get a sentence telling them to
// use `<angle brackets>` or to drop the escape.
const ESCAPED_BRACKET = /\\[()[\]]/;

test('a document is named by its whole path, not by a path that ends with it', () => {
  const names = (text, doc) => namesDocs(text, [doc]).length === 1;
  assert.ok(names('see docs/plan.md for the rest', 'docs/plan.md'));
  assert.ok(names('See docs/plan.md.', 'docs/plan.md'), 'at the end of a sentence');
  assert.ok(names('see ./docs/plan.md', 'docs/plan.md'), 'the same path written with ./');
  assert.ok(names('read("docs/plan.md")', 'docs/plan.md'), 'quoted in code');
  assert.ok(!names('see old/docs/plan.md', 'docs/plan.md'),
    'a retired copy is not the live document, and counting it let an orphan out of the ledger');
  assert.ok(!names('see docs/plan.md.bak', 'docs/plan.md'), 'nor is a backup of it');
  // The other half of the lookahead. Without it `(?!\.[\w-])` alone, these three each
  // named `docs/plan.md`, and a word character or a hyphen straight after `.md` is the
  // commonest way a different file is spelled.
  assert.ok(!names('see docs/plan.mdx', 'docs/plan.md'), 'a different extension');
  assert.ok(!names('see docs/plan.md-old', 'docs/plan.md'), 'a hyphenated sibling');
  assert.ok(!names('see docs/plan.md5', 'docs/plan.md'), 'a checksum beside it');
  // A path UNDER something named like the document, and an editor's backup of it. Found by
  // two reviews independently, and both counted as mentions.
  assert.ok(!names('see docs/plan.md/notes.txt', 'docs/plan.md'), 'a path under it');
  assert.ok(!names('see docs/plan.md~', 'docs/plan.md'), "an editor's backup");
  // And the two spellings that must survive all of that.
  assert.ok(names('See docs/plan.md.', 'docs/plan.md'), 'at the end of a sentence');
  assert.ok(names('see ./docs/plan.md', 'docs/plan.md'), 'written with ./');
});

// The lookbehind changes no answer — it is there for cost, and a cost that was quadratic
// is still a way for this scan to stop working. A timing assertion is usually a flake, so
// this one is sized to be impossible to fail by accident: the anchored token reads 200,000
// path characters in a few milliseconds and the unanchored one takes about a hundred
// seconds, so a five-second bound has three orders of magnitude of headroom and still goes
// red on the shape it is about.
test('a long run of path characters does not stall the scan', () => {
  const haystack = `see ${'a/b-c.d'.repeat(28000)} and nothing else`;
  const started = Date.now();
  assert.deepEqual(mentionedPaths(haystack).size, 0, 'the probe text should name nothing');
  const took = Date.now() - started;
  assert.ok(took < 5000, `${haystack.length} path characters took ${took}ms: the token is`
    + ' retrying from every position inside the run again');
});

// `namesDocs` is pinned above, and that left the CALL SITE free: reverting it to
// `text.includes(doc)` passed all eight tests, because on this tree the two answers differ
// by one document and that one is a root. So the scan is asked about a text it cannot get
// from the tree.
test('the scan itself reads a mention as a whole path, not only the helper does', () => {
  const named = (text) => namedBySource(['docs/plan.md'], ['probe.ts'], () => text);
  assert.deepEqual(named('see docs/plan.md for the rest'), ['docs/plan.md']);
  assert.deepEqual(named('see old/docs/plan.md'), [],
    'the scan counted a path that merely ends with the document');
  assert.deepEqual(named('see docs/plan.md.bak'), [], 'nor a backup of it');
});

// And the same question of the scan itself, not of the helper it calls. The only mention
// of this document in the fake tree is a longer path that ends with it, so a scan that
// compares by substring calls it reachable and lets a real orphan out of the ledger.
test('the whole scan rejects a path that merely ENDS with a document', () => {
  const retired = 'See old/docs/plan.md for the copy we kept.';
  const seen = walk(['docs/plan.md'], ['probe.ts'], () => retired, () => []);
  assert.deepEqual([...seen], [],
    'old/docs/plan.md counted as a mention of docs/plan.md, so an orphan reads as reachable');
});

test('a document this scan cannot read is refused, not quietly skipped', () => {
  // The predicate first, on both sides, so the scan below cannot pass by never matching.
  assert.match('[a \\] b](x.md)', ESCAPED_BRACKET, 'an escaped bracket in link text');
  assert.match('[Guide](docs/missing\\(v2.md)', ESCAPED_BRACKET, 'an escaped parenthesis');
  assert.doesNotMatch('[Guide](docs/plan(v2).md)', ESCAPED_BRACKET, 'balanced brackets are read');
  assert.doesNotMatch('a \\n in prose, and a (parenthesis)', ESCAPED_BRACKET);

  const unreadable = docs.filter((file) => ESCAPED_BRACKET.test(withoutFences(read(file))));
  assert.deepEqual(unreadable, [],
    'document(s) holding an escaped bracket or parenthesis: '
    + `${unreadable.join(', ')}. This scan reads links with patterns that do not handle `
    + 'escapes, so a link written that way would go unchecked. Write the destination in '
    + '<angle brackets>, or drop the escape.');
});

test('every link to a document resolves, so this checks links and not only reachability', () => {
  // Reachability alone passed while a link was broken: a target that does not exist was
  // dropped before anything looked at it, and its document then showed up as an orphan
  // somewhere else entirely, or sat in the ledger looking deliberate.
  const broken = [];
  for (const file of docs) {
    for (const { link, target, rooted } of documentLinks(file)) {
      if (!link.endsWith('.md') && !/\.md$/.test(target)) continue;
      if (rooted) broken.push(`${file} -> ${link} (root-absolute: write it relative)`);
      else if (!tracked.includes(target)) broken.push(`${file} -> ${link} (no such file)`);
    }
  }
  assert.deepEqual(broken, [], `broken document link(s):\n  ${broken.join('\n  ')}`);
});

test('a reference definition nothing uses is not a link', () => {
  // `[unused]: docs/orphan.md` renders nothing. Counting it made an orphan look reachable
  // through a definition no reader can follow, which let it out of the ledger.
  assert.deepEqual([...usedLabels('See [Guide][guide] and [other].')], ['guide', 'other']);
  assert.deepEqual([...usedLabels('[guide][]')], ['guide'], 'a collapsed reference is a use');
  assert.deepEqual([...usedLabels('[A  Guide][The   Label]')], ['the label'],
    'a label matches with its whitespace collapsed and its case folded');
  assert.deepEqual([...usedLabels('[Guide](docs/x.md)\n[unused]: docs/orphan.md')], [],
    'an inline link\u2019s text and a definition\u2019s own label are not uses');
});

// Both patterns above read somebody else's grammar, and each had a shape that read as a
// link when CommonMark says it is not. Accepting one is not harmless in either
// direction: a missing closing parenthesis made prose demand a file, and a sentence that
// merely starts like a definition reserved its label, which dropped the real definition
// below it and left a genuine broken link unchecked.
test('only a real link counts as one, and a real definition is not blocked by prose', () => {
  // Inline links, in the shapes that are links.
  assert.deepEqual(linkDestinations('[a](docs/x.md)'), ['docs/x.md']);
  assert.deepEqual(linkDestinations('[a](<docs/a b.md>)'), ['docs/a b.md']);
  assert.deepEqual(linkDestinations('[a](docs/plan(v2).md)'), ['docs/plan(v2).md'],
    'a destination may hold balanced brackets');
  assert.deepEqual(linkDestinations('[a](docs/x.md "A title")'), ['docs/x.md']);
  assert.deepEqual(linkDestinations("[a](docs/x.md 'A title')"), ['docs/x.md']);

  // ...and the shapes that are not.
  assert.deepEqual(linkDestinations('[a](docs/x.md'), [], 'no closing bracket, no link');
  assert.deepEqual(linkDestinations('see [a]: docs/x.md in passing'), [],
    'prose is not a definition');

  // A definition, and then the same label claimed by prose above it. The first DEFINITION
  // wins, which is not the same as the first line that looks like one.
  assert.deepEqual(linkDestinations('[Guide][guide]\n\n[guide]: docs/guide.md'),
    ['docs/guide.md']);
  assert.deepEqual(
    linkDestinations('[Guide][guide]\n\n[guide]: see below for the real one\n\n[guide]: docs/guide.md'),
    ['docs/guide.md'],
    'a line that only starts like a definition must not reserve the label');
  // Two real definitions, and the first renders.
  assert.deepEqual(
    linkDestinations('[Guide][guide]\n\n[guide]: docs/first.md\n\n[guide]: docs/second.md'),
    ['docs/first.md']);
  // A definition with a title is still a definition.
  assert.deepEqual(linkDestinations('[Guide][guide]\n\n[guide]: docs/guide.md "The guide"'),
    ['docs/guide.md']);
  // And one nothing uses is not a link.
  assert.deepEqual(linkDestinations('[guide]: docs/orphan.md'), []);

  // Requiring the closing bracket made this stricter than CommonMark in three places, and
  // every one turned a false alarm into a silent miss — the worse half of that trade in a
  // check for broken links.
  assert.deepEqual(linkDestinations('[the plan](docs/x.md "the \\"real\\" plan")'),
    ['docs/x.md'], 'a title may hold an escaped delimiter');
  assert.deepEqual(linkDestinations('[the plan](docs/x.md\n  "The plan")'),
    ['docs/x.md'], 'a title may sit on the line after the destination');
  assert.deepEqual(
    linkDestinations('[Guide][guide]\n\n[guide]: docs/guide.md "the \\"real\\" plan"'),
    ['docs/guide.md'], 'so may a definition’s title');

  // The rest of what a definition may look like (CommonMark 4.7). Each of these read as
  // no definition at all, so a document reached only through one looked unreachable and
  // wanted a ledger entry it had not earned.
  assert.deepEqual(linkDestinations('[Guide][guide]\n\n[guide]:\n  docs/guide.md'),
    ['docs/guide.md'], 'the destination may sit on the line after the label');
  assert.deepEqual(linkDestinations('[Guide][guide]\n\n[guide]: <docs/a b.md>'),
    ['docs/a b.md'], 'and may be angle-bracketed, which is how a space is written');
  assert.deepEqual(linkDestinations('[A Guide][the label]\n\n[The  Label]: docs/guide.md'),
    ['docs/guide.md'], 'a definition matches its use with case folded and whitespace collapsed');
  // Four spaces is an indented code block, not a definition (CommonMark 4.4), so this is
  // an example of one and must not reserve the label.
  assert.deepEqual(
    linkDestinations('[Guide][guide]\n\n    [guide]: docs/example.md\n\n[guide]: docs/guide.md'),
    ['docs/guide.md'], 'an indented definition is an example of one');

  // Link text may hold one level of brackets, which is how an image link is written. Both
  // destinations are read: matching the outer link consumes the inner one, so the text is
  // scanned in its own right.
  assert.deepEqual(linkDestinations('[![badge](docs/badge.svg)](docs/page.md)'),
    ['docs/page.md', 'docs/badge.svg']);
  assert.deepEqual(linkDestinations('[the [draft] plan](docs/x.md)'), ['docs/x.md']);

  // A fenced block is an example, not a link — including an example of a definition,
  // which would otherwise reserve a real label.
  //
  // Every fixture here used to be one content line followed by a blank line, which is the
  // only shape the pattern this replaced could handle: all four passed while the stripper
  // read the first line of a block and then ate the line after the closing fence. These
  // are the shapes that showed it.
  for (const [shape, markdown, expected] of [
    ['one line', '```\n[a](docs/example.md)\n```\n', []],
    ['a tilde fence', '~~~md\n[a](docs/example.md)\n~~~\n', []],
    ['two lines', '```\nconst a = 1;\n[a](docs/example.md)\n```\n\n[b](docs/real.md)\n',
      ['docs/real.md']],
    ['a link on the line right after the fence', '```\n[a](docs/example.md)\n```\n[b](docs/real.md)\n',
      ['docs/real.md']],
    ['a four-tick fence holding a three-tick line',
      '````\n```\n[a](docs/example.md)\n```\n````\n\n[b](docs/real.md)\n', ['docs/real.md']],
    ['a backtick fence holding a tilde fence',
      '```\n~~~\n[a](docs/example.md)\n~~~\n```\n\n[b](docs/real.md)\n', ['docs/real.md']],
    ['a fence nothing closes', '```\n[a](docs/example.md)\n', []],
    // A closing fence carries no info string, so this one does not close: the block runs
    // on to the next fence, and the second example is inside it too.
    ['a fence-like line with an info string, which closes nothing',
      '```\n[a](docs/example.md)\n```js\n[b](docs/also-example.md)\n```\n\n[c](docs/real.md)\n',
      ['docs/real.md']],
    ['a definition two lines into a fence',
      '[Guide][guide]\n\n```md\nSee the guide.\n[guide]: docs/example.md\n```\n\n[guide]: docs/guide.md',
      ['docs/guide.md']],
    ['a tab-indented definition, which is indented code',
      '[Guide][guide]\n\n\t[guide]: docs/example.md\n\n[guide]: docs/guide.md', ['docs/guide.md']],
    // A backtick fence's info string may hold no backtick (CommonMark 4.5), so this line
    // is a paragraph with a code span in it. Opening a fence on it dropped the real link
    // below, and left every later fence inverted: the next opener read as a closer.
    ['a code span that looks like a fence', '```not a fence``` is inline code\n\n[b](docs/real.md)\n',
      ['docs/real.md']],
    ['a code span before a real fence',
      '```x``` inline\n\n[b](docs/real.md)\n\n```\n[a](docs/example.md)\n```\n\n[c](docs/real2.md)\n',
      ['docs/real.md', 'docs/real2.md']],
    // A tilde fence has no such rule: tildes in its info string are an info string.
    ['a tilde fence whose info string holds tildes',
      '~~~not~a~fence~~~\n[a](docs/example.md)\n~~~\n\n[b](docs/real.md)\n', ['docs/real.md']],
    // CRLF. Splitting on `\n` alone left a `\r` on every line, which no fence pattern
    // matches, so nothing in the document was a fence at all.
    ['a fence in a CRLF document',
      '```\r\n[a](docs/example.md)\r\n```\r\n\r\n[b](docs/real.md)\r\n', ['docs/real.md']],
    ['a definition fenced in a CRLF document',
      '[Guide][guide]\r\n\r\n```md\r\n[guide]: docs/example.md\r\n```\r\n\r\n[guide]: docs/guide.md\r\n',
      ['docs/guide.md']],
    // A closing fence may be indented up to three spaces, so four is content and the
    // block runs on. Without that, the lines after it leave the block early.
    ['a fence-like line indented four spaces, which closes nothing',
      '```\n[a](docs/example.md)\n    ```\n[b](docs/still-example.md)\n```\n[c](docs/real.md)\n',
      ['docs/real.md']],
  ]) {
    assert.deepEqual(linkDestinations(markdown), expected, `fence: ${shape}`);
  }
});

test('the ledger is capped, so an orphan cannot be parked indefinitely', () => {
  // 79 of 142 documents were ledgered, with nothing stopping the eightieth. A ceiling is
  // what makes "only shrinks" true rather than merely written in a test name.
  assert.ok(ledger.length <= CEILING,
    `the ledger holds ${ledger.length} entries, over its ceiling of ${CEILING}. Link the`
    + ' document or delete it; lower the ceiling when entries go, never raise it quietly.');
});

test('the ledger only shrinks: sorted, no duplicates, every entry still tracked and still unreachable', () => {
  assert.deepEqual(ledger, [...ledger].sort(), 'keep docs-unreachable-ledger.json sorted');
  assert.equal(new Set(ledger).size, ledger.length, 'no duplicate ledger entries');
  const seen = reachable();
  for (const file of ledger) {
    assert.ok(docs.includes(file), `${file} is gone: remove it from docs-unreachable-ledger.json`);
    assert.ok(!seen.has(file), `${file} is reachable now: remove it from docs-unreachable-ledger.json`);
  }
});
