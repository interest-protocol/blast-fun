// AGENTS.md: "Keep implementation detail out of the interface: checkpoints, cursors,
// indexer hints and internal replay controls belong in logs, operator tools and test
// fixtures." A trader does not know what a checkpoint is, and a screen that mentions one
// is telling them about our plumbing instead of their money.
//
// This is a ratchet over copy surfaces, not a proof: it reads string literals, template
// literals, JSX text and copy props. Copy assembled from fragments at runtime can still
// slip through, so a new hit means fix the copy, and a deliberate exception goes in
// ui-language-legacy.json with the reason in the commit.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Bare "index" is deliberately absent. Loop counters, `z-index` and "Document index" are
// not indexer vocabulary, and banning the word would bury the real hits in noise.
export const WORD = new RegExp(
  '\\b(indexed|indexing|indexer|indexers'
  + '|checkpoint|checkpoints|cursor|cursors|watermark|watermarks|provenance'
  + '|replay|replays|replayed|replaying|backfill|backfills|backfilled|backfilling)\\b'
  + '|\\b(?:the|our) index\\b',
  'i',
);
// Single-line only: a template literal allowed to cross newlines swallows the code
// between two unrelated backticks and reports comments as copy.
const LITERAL = /"((?:[^"\\\n]|\\.){4,})"|'((?:[^'\\\n]|\\.){4,})'|`((?:[^`\\\n]|\\.){4,})`/g;
const JSX_TEXT = /> *([A-Za-z][^<>\n]*?) *[<{]/g;
const COPY_PROP = new RegExp(
  '\\b(term|label|aria-label|title|placeholder|alt|heading|empty|caption|summary'
  + '|reason|message|detail|hint|note|tooltip|cta|body|text|sub|content|description)'
  + '\\s*[:=]\\s*["\'`]([^"\'`\\n]{4,})["\'`]',
  'g',
);
// Code that happens to sit between quotes, plus paths, imports and CSS declarations.
const NOT_COPY = [
  /^[@./#]/, /^[a-z-]+:\s/, /\.(ts|tsx|css|svg|png|json|mjs)$/,
  /=>|===|!==|\+\+|&&|\|\|/, /\b(return|const|let|function|typeof|await)\b/,
  // Type syntax, which `> ... <` picks up out of a conditional or generic type.
  /\b(extends|keyof|infer|satisfies|readonly|implements)\b/,
  // An expression that builds something, such as a query string. Allowing escapes inside
  // a literal let these through: a URL template with `/\s+/g` in it used to stop at the
  // backslash, and now does not.
  /\bnew\s+[A-Z]/,
];
const COMMENT = /^\s*(\/\/|\/\*|\*)/;

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const tracked = (...paths) =>
  execFileSync('git', ['ls-files', '-z', ...paths], { cwd: ROOT, encoding: 'utf8' })
    .split('\0').filter(Boolean);

/**
 * Every source file that can put words on a screen. The interface, not the server: in
 * `packages/core` a checkpoint really is a Sui checkpoint in SQL, and renaming it there
 * would be wrong, so only the named user-facing copy module is read.
 */
export function copyFiles() {
  return tracked('apps/web/src', 'packages/core/src/lib/public-error-messages.ts')
    .filter((file) => /\.tsx?$/.test(file))
    .filter((file) => !/\.test\.tsx?$|\/test\/|\/tests\/|fixture/.test(file));
}

const letterWords = (text) => (text.match(/[A-Za-z][a-z]+/g) ?? []).length;

/**
 * The copy one line puts on a screen, as [text, isACopySurface] pairs. A copy prop and
 * JSX text are copy surfaces: whatever sits there is shown to someone, so a one-word
 * value counts. A bare string literal is not, because most of them are identifiers.
 */
export function copyOnLine(line) {
  const surfaces = new Set([...line.matchAll(COPY_PROP)].map((match) => match[2]));
  for (const match of line.matchAll(JSX_TEXT)) surfaces.add(match[1]);
  const found = new Set(surfaces);
  for (const match of line.matchAll(LITERAL)) found.add(match[1] ?? match[2] ?? match[3]);
  return [...found].map((text) => [text, surfaces.has(text)]);
}

// The exclusions apply to every surface: a copy prop holding a path or an operator is
// still not copy. Only the two-word rule is waived, because a surface is always shown.
export const isCopy = (text, onSurface) =>
  !NOT_COPY.some((pattern) => pattern.test(text)) && (onSurface || letterWords(text) >= 2);

const hitsOnLine = (line) =>
  copyOnLine(line).filter(([text, fromProp]) => WORD.test(text) && isCopy(text, fromProp));

export const namesPlumbing = (line) => hitsOnLine(line).length > 0;

/** Every piece of copy that names our plumbing, as "<file>:<copy>", sorted. */
export function violations() {
  const found = new Set();
  for (const file of copyFiles()) {
    for (const line of readFileSync(join(ROOT, file), 'utf8').split('\n')) {
      if (COMMENT.test(line)) continue;
      for (const [text] of hitsOnLine(line)) found.add(`${file}:${text}`);
    }
  }
  return [...found].sort();
}
