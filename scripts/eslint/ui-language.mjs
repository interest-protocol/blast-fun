// Keep implementation detail out of the interface: no screen names a checkpoint, cursor,
// indexer, watermark, backfill, replay or blast-infra. The rule is in the workspace
// AGENTS.md; this is the check, and it is an ESLint rule rather than a text scan.
//
// WHY IT IS AN AST RULE, since four earlier rounds of this check were not.
//
// Reading source as text cannot tell JSX copy from code. The ambiguity is exact: between a
// `}` and a `<` sit both of these, and no character-level rule separates them.
//
//     }, counted on this device<                 // copy a trader reads
//     }, onClick: (event: BaseUIEvent<           // code
//
// Four rounds tried. Each closed the shapes a review had cited and opened others: round
// three exempted every short label after a value (`{pct}% indexed`), and round four, fixing
// that, went backwards on ten shapes the previous commit caught (`<p>Indexing is behind,
// {name}</p>`, `<span>Indexer lag ({seconds}s)</span>`) and began reporting plain code as
// copy (`y > 1 ? cursor : checkpoint < 2`). The cause was never a missing case.
//
// The parser already knows. A `JSXText` node IS copy, by construction, so every
// code-shape exclusion this file used to carry — keyword openings, statement punctuation,
// continuation characters, word counts standing in for "reads like code" — is deleted
// rather than refined. A template literal's expressions are not in its quasis, so there is
// nothing to strip. Copy that spans lines is one node, so there is no run to stitch.
//
// What remains is one honest judgement, on a BARE string literal: a string's contents are
// a string whatever the code around it does, so asking "does this read as a sentence"
// there is fair, and it is the only place a word count is used.
import { readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const legacy = JSON.parse(readFileSync(join(HERE, 'ui-language-legacy.json'), 'utf8'));
const allowed = new Set(legacy);

/** Our plumbing, in the words a trader would see. */
export const WORD = new RegExp(
  '\\b(indexes|indexed|indexing|indexer|indexers|reindex|reindexes|reindexed|reindexing'
  + '|checkpoint|checkpoints|checkpointed|cursor|cursors|watermark|watermarks|provenance'
  + '|replay|replays|replayed|replaying|backfill|backfills|backfilled|backfilling)\\b'
  + '|\\b(?:the|our) index\\b'
  + '|blast[-_]infra',
  'i',
);

// A bare literal that is plainly not copy, by its own content. These are about what the
// string IS — a path, a URL, a query string, a CSS declaration, a type tag — not about the
// code around it, which is why they survive the move to the AST.
// An attribute or object key whose value someone reads. The POSITION settles that, so a
// string here needs no sentence test — only a guard against the one thing a copy prop also
// carries: a reason code or query key on the wire. An identifier has no spaces and joins
// its words with a separator, which is how `indexer-lag` differs from `Indexed:`.
const COPY_KEY = new Set([
  'term', 'label', 'ariaLabel', 'aria-label', 'title', 'placeholder', 'alt', 'heading',
  'header', 'headline', 'subtitle', 'subheading', 'empty', 'caption', 'summary', 'legend',
  'prompt', 'blurb', 'tagline', 'reason', 'message', 'detail', 'hint', 'helper',
  'helperText', 'note', 'tooltip', 'cta', 'body', 'text', 'sub', 'content', 'description',
  'footer',
]);
const IDENTIFIER = /^[a-z0-9]+(?:[-_][a-z0-9]+)+$/;

const attributeName = (node) =>
  node?.type === 'JSXAttribute'
    ? (node.name?.type === 'JSXNamespacedName' ? node.name.name?.name : node.name?.name)
    : null;

/** The copy key this string sits under, or null when its position settles nothing. */
function copyPosition(node) {
  const parent = node.parent;
  const holder = parent?.type === 'JSXExpressionContainer' ? parent.parent : parent;
  const attribute = attributeName(holder);
  if (attribute) return COPY_KEY.has(attribute) ? attribute : null;
  if (holder?.type === 'Property') {
    const key = holder.key?.name ?? holder.key?.value;
    return typeof key === 'string' && COPY_KEY.has(key) ? key : null;
  }
  return null;
}

const LABEL_WORD = /^[A-Z][a-z]+$/;
/** Words as a reader sees them: whitespace-separated tokens with letters in them. */
export const letterWords = (text) =>
  text.split(/\s+/).filter((word) => /[A-Za-z]{2,}/.test(word)).length;

export const plainText = (text) => text.replace(/\s+/g, ' ').trim();

const NOT_COPY = [
  /^[@./#]/, /\.(ts|tsx|css|svg|png|json|mjs)$/, /:\/\//, /[?&]\w+=/,
  /\b\w+\??\.\w+\??\.\w+/, /\w\(/,
  // A CSS declaration (`grid-column: span 2`), gated on length because copy opens the same
  // way — `note: indexing is behind the chain` — and a declaration is short.
  (text) => /^[a-z-]+:\s/.test(text) && letterWords(text) < 4,
];

/**
 * A string reads as copy when it reads as a sentence or a label. This is for a string
 * whose POSITION does not already settle it: a bare literal, and a copy prop, which
 * carries both a sentence a trader reads and a code only the wire sees (`reason:
 * 'indexer-lag'`). An identifier has no spaces in it; copy is capitalised or longer.
 */
export function readsAsCopy(text) {
  if (NOT_COPY.some((rule) => (rule instanceof RegExp ? rule.test(text) : rule(text)))) {
    return false;
  }
  return letterWords(text) >= 2 || LABEL_WORD.test(text);
}

/** The text of a template literal: its quasis only, because its expressions are not text. */
const templateText = (node) => node.quasis.map((quasi) => quasi.value.cooked ?? '').join(' ');

export const uiLanguage = {
  meta: {
    type: 'problem',
    // `ledger: false` reports what the rule would say with no exemptions at all. Its own
    // test needs that: an entry can only be shown to still apply by re-deriving it, and
    // the ledger is what stops the rule reporting it.
    schema: [{ type: 'object', properties: { ledger: { type: 'boolean' } }, additionalProperties: false }],
    messages: {
      plumbing: 'This names our plumbing on screen: "{{text}}". Say what the trader gets instead — "Live data is behind the chain", "No holders yet", "Updated 12:04". Checkpoints, cursors, indexer hints and replay controls belong in logs and operator tools.',
    },
  },
  create(context) {
    const file = relative(context.cwd, context.filename).replaceAll('\\', '/');
    const exempt = context.options[0]?.ledger !== false;
    const report = (node, raw) => {
      const text = plainText(raw);
      if (!text || !WORD.test(text)) return;
      if (exempt && allowed.has(`${file}:${text}`)) return;
      context.report({ node, messageId: 'plumbing', data: { text } });
    };
    // A copy prop is read by someone whatever it says, so only an identifier is excluded.
    // Anywhere else the position settles nothing, and the sentence test decides.
    const reportString = (node, raw) => {
      const text = plainText(raw);
      if (copyPosition(node)) {
        if (!IDENTIFIER.test(text)) report(node, raw);
      } else if (readsAsCopy(text)) report(node, raw);
    };
    return {
      // Copy, by construction. No heuristic reaches this.
      JSXText(node) {
        report(node, node.value);
      },
      Literal(node) {
        if (typeof node.value !== 'string') return;
        reportString(node, node.value);
      },
      TemplateLiteral(node) {
        reportString(node, templateText(node));
      },
    };
  },
};
