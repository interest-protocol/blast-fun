// AGENTS.md: "Keep implementation detail out of the interface: checkpoints, cursors,
// indexer hints and internal replay controls belong in logs, operator tools and test
// fixtures." A trader does not know what a checkpoint is, and a screen that mentions one
// is telling them about our plumbing instead of their money.
//
// This is a ratchet over copy surfaces, not a proof. What it reads: string and template
// literals, copy props, and JSX text, including JSX text that spans several lines, which
// is how most copy in this codebase is actually written. What it still cannot read is
// copy assembled from fragments at run time, a one-word lower-case literal, which is far
// more often a key or a reason code than a label, and a plumbing word that appears only
// inside a `${...}`, which is a variable name and not words. So a new hit means fix the copy,
// and a deliberate exception goes in ui-language-legacy.json with the reason in the
// commit.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { git } from './git-env.mjs';

// Bare "index" is deliberately absent. Loop counters, `z-index` and "Document index" are
// not indexer vocabulary, and banning the word would bury the real hits in noise.
// "indexes" is here, because on a screen it is always the verb or the plural noun, never
// a counter. So is the indexer's own service name: a trader has no idea what it is.
export const WORD = new RegExp(
  '\\b(indexes|indexed|indexing|indexer|indexers|reindex|reindexes|reindexed|reindexing'
  + '|checkpoint|checkpoints|checkpointed|cursor|cursors|watermark|watermarks|provenance'
  + '|replay|replays|replayed|replaying|backfill|backfills|backfilled|backfilling)\\b'
  + '|\\b(?:the|our) index\\b'
  + '|blast[-_]infra',
  'i',
);
// Single-line only: a template literal allowed to cross newlines swallows the code
// between two unrelated backticks and reports comments as copy.
const LITERAL = /"((?:[^"\\\n]|\\.){4,})"|'((?:[^'\\\n]|\\.){4,})'|`((?:[^`\\\n]|\\.){4,})`/g;
// JSX text, across lines. A run of text sits between a `>` or `}` and the next `<` or
// `{`, and carries no `=`, no angle bracket or brace and no quote. A parenthesis IS
// allowed, because copy uses one — "Holders (indexed) / total" — so what rules code out
// is a call written as `word(`, below, rather than the bracket itself.
//
// A semicolon is allowed through, unlike the first version of this: real copy uses one
// ("Trade data is delayed; recent trades may be missing.") and excluding it made this
// check blind to every sentence that does. A statement that reaches here instead is
// caught by CODE_START.
//
// `}` opens a run as well as `>`, because `<p>{count} trades indexed</p>` puts its words
// after the expression, and reading only after `>` missed every one of those.
const JSX_RUN = /[>}]([^<>{}'"`=]*[A-Za-z]{2,}[^<>{}'"`=]*)[<{]/g;
const COPY_PROP = new RegExp(
  '\\b(term|label|ariaLabel|aria-label|title|placeholder|alt|heading|header|headline'
  + '|subtitle|subheading|empty|caption|summary|legend|prompt|blurb|tagline'
  + '|reason|message|detail|hint|helper|helperText|note|tooltip|cta|body|text|sub'
  + '|content|description|footer)'
  // `label={"Checkpoint"}` is the same surface as `label="Checkpoint"`, and reading only
  // the second form let a brace-wrapped value through.
  + '\\s*[:=]\\s*\\{?\\s*["\'`]([^"\'`\\n]{4,})["\'`]',
  'g',
);
// A statement that the JSX-run or literal match picked up. Anchored at the start on
// purpose: an unanchored `\b(return|let|await)\b` exempted real copy — "Your return
// updates once indexing catches up" and "Please let the indexer catch up" both carry a
// keyword mid-sentence, and both are exactly the copy this check exists to find.
const CODE_START = new RegExp(
  '^(return|const|let|var|function|class|import|export|await|async|typeof|new|delete'
  + '|void|yield|throw|try|catch|finally|else|case|break|continue|default|do|if|for'
  + '|while|switch|in|of|instanceof|extends|implements|keyof|infer|satisfies|readonly'
  + '|as|null|undefined|true|false)\\b',
);
// An interpolation is not copy. `${at.toLocaleTimeString()}` and `${state.view.name}` are
// a call and a member path, so leaving them in the text handed two exclusions meant for
// code a reason to exempt the sentence around them — which is how
// `Updated ${state.view.name} — indexing is behind` was exempt. The words a trader reads
// are what is left once the braces are gone.
const INTERPOLATION = /\$\{[^{}]*\}/g;
export const plainText = (text) =>
  text.replace(INTERPOLATION, ' ').replace(/\s+/g, ' ').trim();

// Shapes that are not copy wherever they appear: a path, an import, a CSS declaration, a
// filename, a member path, a URL, a query string, a call.
const NOT_COPY = [
  /^[@./#]/, /\.(ts|tsx|css|svg|png|json|mjs)$/,
  // A member expression two dots deep, optional chaining included. Copy does not write
  // `state.view.snapshot` or `part?.provenance?.timestampMs`, and allowing a semicolon
  // through let a ternary over one read as a sentence.
  /\b\w+\??\.\w+\??\.\w+/,
  // A URL. `^[a-z-]+:\s` wants a space after the colon, so a bare link slipped past it.
  /:\/\//,
  // A query key, which reads as a word followed by `=`: `trades?cursor=abc`. Without
  // this, only a query string with a scheme in front of it was excluded.
  /[?&]\w+=/,
  // A call: an identifier with a parenthesis against it. Parentheses alone are not
  // enough, because copy opens one after a space — "Holders (indexed)", "answer (why)".
  /\w\(/,
  // A CSS declaration (`grid-column: span 2`). It is gated on length, because copy opens
  // the same way — `note: indexing is behind the chain` was exempt as a declaration even
  // on a copy prop — and a declaration is short where a sentence is not.
  (text) => /^[a-z-]+:\s/.test(text) && letterWords(text) < 4,
];
// Shapes that only tell us something when the text was NOT already a string. A quoted
// literal and a copy prop are strings by construction, so these four say nothing about
// them — and each one exempted real copy: "If indexing is behind, your balance may lag"
// starts with a keyword, "— indexing is behind the chain" starts with a dash, and
// "Trades && fees are replayed" carries an operator only because someone typed one.
const CODE_SHAPE = [
  /=>|===|!==|\+\+|&&|\|\|/,
  // An expression that builds something, such as a query string. Anchored for the same
  // reason as CODE_START: unanchored, it exempted "Waiting for a new Sui checkpoint".
  /^new\s+[A-Z]/,
];
// Text that opens where code was interrupted: the tail of an argument list, a type member
// list, a ternary arm, a chain. This is NOT "does not start with a letter". A bullet, a
// bracket, a percent sign or a digit opens a label, which is how this app writes a short
// one — `· Indexed`, `(indexed)`, `{pct}% indexed`, `{count} (indexed by {source})` — and
// treating every non-letter opening as code exempted 82 short runs, about half of them
// real labels.
const CODE_CONTINUATION = /^[,;:)\]}?|&.]/;
// A run that OPENS a group is code only where it also carries a statement's punctuation:
// `(read: T, checkpoint: number)` does; `(indexed)` and `(as of the last checkpoint we
// saw {n})` do not.
const OPENS_GROUP = /^[([{]/;
// A keyword that opens a call or a condition: the parenthesis is against it. Accepting a
// parenthesis anywhere in the run instead would exempt `new holders (indexed) today`,
// which is the very shape this check exists to read.
const CALL_OPENING = /^(?:if|for|while|switch|return|new|await|typeof|catch|delete)\s*\(/;
// Text that ENDS where code continues: a ternary arm, an operator, an open group. The
// space matters — `current :` is a ternary, `Indexed:` is a label.
const CODE_CONTINUES = /\s[?:|&.]$|[,;([{=]$/;
// Punctuation a statement, a type or an argument list carries and a sentence does not: a
// semicolon, a ternary's spaced `?`, a bracket, an annotation (`cursor: string`), a union
// (`number | undefined`), or a parenthesis that never closes, because copy balances its
// own ("Holders (indexed) / total") and a truncated run of code does not. Several of
// these appear in copy too — "Lost? Reconnect", "Note: indexing is behind the chain" —
// which costs nothing, because this only ever decides whether to trust how a run STARTS,
// and copy like that does not start with a keyword or a comma.
const CODE_PUNCTUATION = /;|\s\?\s|[[\]]|&&|\|\||\+\+|\w:\s|\s\|\s/;
const COMMENT = /^\s*(\/\/|\/\*|\*)/;
// A label written as a single capitalised word: "Checkpoint", "Provenance", "Replay".
// One-word literals are usually keys, so they are not copy by default — but a plumbing
// word capitalised like a label is the exact thing we take off screens, and it reached a
// row title through `[["Checkpoint", value]]` with no copy prop to notice it.
const LABEL_WORD = /^[A-Z][a-z]+$/;

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const tracked = (...paths) =>
  git(['ls-files', '-z', ...paths], { cwd: ROOT }).split('\0').filter(Boolean);

/**
 * Every source file that can put words on a screen. The interface, not the server: in
 * `packages/core` a checkpoint really is a Sui checkpoint in SQL, and renaming it there
 * would be wrong, so only the modules whose strings reach the browser are read. All three
 * error maps are here: they merge into one `PUBLIC_MESSAGES`, and reading only the first
 * left two thirds of the trader's error copy unscanned.
 */
export function copyFiles() {
  return tracked(
    'apps/web/src',
    'packages/core/src/lib/public-error-messages.ts',
    'packages/core/src/modules/social/contracts/errors.ts',
    'packages/core/src/modules/presale/contracts/errors.ts',
  )
    .filter((file) => /\.tsx?$/.test(file))
    .filter((file) => !/\.test\.tsx?$|\/test\/|\/tests\/|fixture/.test(file));
}

// Words, counted the way a reader sees them: whitespace-separated tokens with letters in
// them. The old count was `[A-Za-z][a-z]+`, which broke on a hyphen and ignored capitals,
// so `indexer-lag` counted as two words and was read as a sentence — eleven of the
// ledgered entries are identifiers like that — while `"INDEXER LAG"` counted as none and
// was exempt. An identifier has no spaces in it; a sentence does.
const letterWords = (text) => text.split(/\s+/).filter((word) => /[A-Za-z]{2,}/.test(word)).length;

/** Comments, removed, so prose in a comment is not read as copy. */
export function withoutComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, '$1');
}

/** Every run of JSX text in a whole file, whitespace collapsed, in source order. */
export function jsxText(text) {
  const runs = [];
  for (const match of withoutComments(text).matchAll(JSX_RUN)) {
    const run = match[1].replace(/\s+/g, ' ').trim();
    if (run) runs.push(run);
  }
  return runs;
}

/**
 * The copy one line puts on a screen, as [text, kind] pairs, where kind is 'surface',
 * 'jsx' or 'literal'. The same text found twice keeps the strongest claim: a copy prop
 * beats a JSX run, and both beat the bare literal the quotes also match.
 */
export function copyOnLine(line) {
  const found = new Map();
  for (const match of line.matchAll(COPY_PROP)) found.set(match[2], 'surface');
  for (const match of line.matchAll(JSX_RUN)) {
    const run = match[1].replace(/\s+/g, ' ').trim();
    if (run && !found.has(run)) found.set(run, 'jsx');
  }
  for (const match of line.matchAll(LITERAL)) {
    const literal = match[1] ?? match[2] ?? match[3];
    if (!found.has(literal)) found.set(literal, 'literal');
  }
  return [...found];
}

/**
 * Whether this text is words a trader reads, judged by where it was found. `kind` is
 * `'literal'` for a bare string literal, `'surface'` for a copy prop — whatever sits
 * there is shown to someone, so one word counts — or `'jsx'` for raw source between two
 * tags, which is the only kind the code shapes can tell us anything about.
 */
export function isCopy(text, kind) {
  const plain = plainText(text);
  if (NOT_COPY.some((rule) => (rule instanceof RegExp ? rule.test(plain) : rule(plain)))) {
    return false;
  }
  if (kind === 'jsx') {
    if (CODE_SHAPE.some((pattern) => pattern.test(plain))) return false;
    if (CODE_CONTINUATION.test(plain) || CODE_CONTINUES.test(plain)) return false;
    const statement = CODE_PUNCTUATION.test(plain);
    // A keyword opening is code where the run carries a statement's punctuation, or where
    // it opens a call or a condition: `if (frame.checkpoint`. "Under three words" is not
    // evidence on its own — `in replay` and `new checkpoint` are two words and both copy.
    if (CODE_START.test(plain) && (statement || CALL_OPENING.test(plain))) return false;
    if (OPENS_GROUP.test(plain) && statement) return false;
  }
  // One word is copy only where it is written as copy: `Checkpoint`, not `indexer-lag`.
  // That bar covers a prop value as well as a bare literal, because the same `reason` prop
  // carries both a sentence a trader reads and a code only the wire ever sees.
  return kind === 'jsx' || letterWords(plain) >= 2 || LABEL_WORD.test(plain);
}

/** Whether the words left once the interpolations are gone name our plumbing. */
export const namesPlumbingIn = (text) => WORD.test(plainText(text));

const hitsOnLine = (line) =>
  copyOnLine(line).filter(([text, kind]) => namesPlumbingIn(text) && isCopy(text, kind));

export const namesPlumbing = (line) => hitsOnLine(line).length > 0;

/** Every piece of copy that names our plumbing, as "<file>:<copy>", sorted. */
export function violations() {
  const found = new Set();
  for (const file of copyFiles()) {
    const text = readFileSync(join(ROOT, file), 'utf8');
    for (const line of text.split('\n')) {
      if (COMMENT.test(line)) continue;
      for (const [copy] of hitsOnLine(line)) found.add(`${file}:${copy}`);
    }
    // The line scan cannot see a run of text that spans lines, and most JSX copy does.
    for (const run of jsxText(text)) {
      if (namesPlumbingIn(run) && isCopy(run, 'jsx')) found.add(`${file}:${run}`);
    }
  }
  return [...found].sort();
}
