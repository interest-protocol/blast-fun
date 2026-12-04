// AGENTS.md: "Keep implementation detail out of the interface: checkpoints, cursors,
// indexer hints and internal replay controls belong in logs, operator tools and test
// fixtures." A trader does not know what a checkpoint is, and a screen that mentions one
// is telling them about our plumbing instead of their money.
//
// This is a ratchet over copy surfaces, not a proof. What it reads: string and template
// literals, copy props, and JSX text, including JSX text that spans several lines, which
// is how most copy in this codebase is actually written. What it still cannot read is
// copy assembled from fragments at run time, and a one-word lower-case literal, which is
// far more often a key or a reason code than a label. So a new hit means fix the copy,
// and a deliberate exception goes in ui-language-legacy.json with the reason in the
// commit.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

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
// Code that happens to sit between quotes, plus paths, imports and CSS declarations.
const NOT_COPY = [
  /^[@./#]/, /^[a-z-]+:\s/, /\.(ts|tsx|css|svg|png|json|mjs)$/,
  /=>|===|!==|\+\+|&&|\|\|/,
  CODE_START,
  // An expression that builds something, such as a query string. Anchored for the same
  // reason as CODE_START: unanchored, it exempted "Waiting for a new Sui checkpoint".
  /^new\s+[A-Z]/,
  // A run that does not begin with a word: a type member list (`; checkpoint: number`),
  // the tail of an argument list (`, cursor: string`), an array type (`[]; props:`).
  /^[^A-Za-z]/,
  // A member expression two dots deep, optional chaining included. Copy does not write
  // `state.view.snapshot` or `part?.provenance?.timestampMs`, and allowing a semicolon
  // through let a ternary over one read as a sentence.
  /\b\w+\??\.\w+\??\.\w+/,
  // A URL. `^[a-z-]+:\s` wants a space after the colon, so a bare link slipped past it.
  /:\/\//,
  // A call: an identifier with a parenthesis against it. Parentheses alone are not
  // enough, because copy opens one after a space — "Holders (indexed)", "answer (why)".
  /\w\(/,
];
const COMMENT = /^\s*(\/\/|\/\*|\*)/;
// A label written as a single capitalised word: "Checkpoint", "Provenance", "Replay".
// One-word literals are usually keys, so they are not copy by default — but a plumbing
// word capitalised like a label is the exact thing we take off screens, and it reached a
// row title through `[["Checkpoint", value]]` with no copy prop to notice it.
const LABEL_WORD = /^[A-Z][a-z]+$/;

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const tracked = (...paths) =>
  execFileSync('git', ['ls-files', '-z', ...paths], { cwd: ROOT, encoding: 'utf8' })
    .split('\0').filter(Boolean);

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

const letterWords = (text) => (text.match(/[A-Za-z][a-z]+/g) ?? []).length;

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
 * The copy one line puts on a screen, as [text, isACopySurface] pairs. A copy prop is a
 * copy surface: whatever sits there is shown to someone, so a one-word value counts. A
 * bare string literal is not, unless it is a plumbing word capitalised like a label.
 */
export function copyOnLine(line) {
  const surfaces = new Set([...line.matchAll(COPY_PROP)].map((match) => match[2]));
  for (const match of line.matchAll(JSX_RUN)) {
    const run = match[1].replace(/\s+/g, ' ').trim();
    if (run) surfaces.add(run);
  }
  const found = new Set(surfaces);
  for (const match of line.matchAll(LITERAL)) found.add(match[1] ?? match[2] ?? match[3]);
  return [...found].map((text) => [text, surfaces.has(text)]);
}

// The exclusions apply to every surface: a copy prop holding a path or an operator is
// still not copy. Only the two-word rule is waived, because a surface is always shown.
export const isCopy = (text, onSurface) =>
  !NOT_COPY.some((pattern) => pattern.test(text))
  && (onSurface || letterWords(text) >= 2 || LABEL_WORD.test(text));

const hitsOnLine = (line) =>
  copyOnLine(line).filter(([text, fromProp]) => WORD.test(text) && isCopy(text, fromProp));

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
      if (WORD.test(run) && isCopy(run, true)) found.add(`${file}:${run}`);
    }
  }
  return [...found].sort();
}
