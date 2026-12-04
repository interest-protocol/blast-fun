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

/**
 * Our plumbing, in the words a trader would see.
 *
 * The boundaries look only at letters, not at `\b`'s word characters, because an
 * underscore is not a boundary to `\b` and so `checkpoint_1` hid the word "checkpoint"
 * from a check whose whole job is to find it. A reader sees the word either way.
 */
export const WORD = new RegExp(
  '(?<![A-Za-z])(indexes|indexed|indexing|indexer|indexers|reindex|reindexes|reindexed'
  + '|reindexing|checkpoints|checkpointed|checkpoint|cursors|cursor|watermarks|watermark'
  + '|provenance|replays|replayed|replaying|replay|backfills|backfilled|backfilling'
  + '|backfill)(?![A-Za-z])'
  + '|(?<![A-Za-z])(?:the|our) index(?![A-Za-z])'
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

// A string's position settles whether anyone reads it, but the string is often not the
// prop's direct child: `label={busy ? 'Indexing\u2026' : 'Live'}` puts a conditional in
// between, and that is the commonest way a status label is written. These node types hand
// a string on to the reader unchanged, so the walk climbs them before asking where it
// landed. Testing the direct parent alone dropped every wrapped label to the word count.
const PASSES_THROUGH = new Set([
  'ConditionalExpression', 'LogicalExpression', 'TemplateLiteral',
  'TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression',
]);
const climbs = (parent) =>
  PASSES_THROUGH.has(parent.type)
  || (parent.type === 'BinaryExpression' && parent.operator === '+');

/** Where this string sits: 'jsx' for an attribute, 'prop' for an object key, else null. */
function copyPosition(node) {
  let child = node;
  while (child.parent && climbs(child.parent)) child = child.parent;
  const parent = child.parent;
  const holder = parent?.type === 'JSXExpressionContainer' ? parent.parent : parent;
  const attribute = attributeName(holder);
  if (attribute) return COPY_KEY.has(attribute) ? 'jsx' : null;
  if (holder?.type === 'Property') {
    const key = holder.key?.name ?? holder.key?.value;
    return typeof key === 'string' && COPY_KEY.has(key) ? 'prop' : null;
  }
  return null;
}

const LABEL_WORD = /^[A-Z][a-z]+$/;
/** Words as a reader sees them: whitespace-separated tokens with letters in them. */
export const letterWords = (text) =>
  text.split(/\s+/).filter((word) => /[A-Za-z]{2,}/.test(word)).length;

export const plainText = (text) => text.replace(/\s+/g, ' ').trim();

// About what the string IS \u2014 a path, a URL, a query string, a member chain, a call.
// Every one of these matches a FRAGMENT, so they are asked only of a string with no
// whitespace in it. Asked of any string they switched off whole sentences: one URL, one
// `(` or one leading `#` was enough, and `'The indexer is behind, see https://status.x'`
// read as not-copy because of its last word.
const NOT_COPY_TOKEN = [
  /^[@./#]/, /\.(ts|tsx|css|svg|png|json|mjs)$/, /:\/\//, /[?&]\w+=/,
  /\b\w+\??\.\w+\??\.\w+/, /\w\(/,
];
// A CSS declaration (`grid-column: span 2`) has whitespace by nature, so it is asked of
// every string, gated on length because copy opens the same way \u2014 `note: indexing is
// behind the chain` \u2014 and a declaration is short.
const cssDeclaration = (text) => /^[a-z-]+:\s/.test(text) && letterWords(text) < 4;

/**
 * A string reads as copy when it reads as a sentence or a label. This is for a string
 * whose POSITION does not already settle it: a bare literal, and a copy prop, which
 * carries both a sentence a trader reads and a code only the wire sees (`reason:
 * 'indexer-lag'`). An identifier has no spaces in it; copy is capitalised or longer.
 */
export function readsAsCopy(text) {
  if (cssDeclaration(text)) return false;
  if (!/\s/.test(text) && NOT_COPY_TOKEN.some((rule) => rule.test(text))) return false;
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
    // Where the position settles nothing, the sentence test decides.
    const reportString = (node, raw) => {
      const text = plainText(raw);
      const position = copyPosition(node);
      // Under a JSX attribute the value is rendered, so there is nothing to subtract: a
      // hyphenated `label="re-indexing"` is still a word on screen. Under an object key the
      // same name also carries a code only the wire sees (`reason: 'indexer-lag'`), and
      // only there does an identifier shape excuse it.
      if (position === 'jsx') report(node, raw);
      else if (position === 'prop') { if (!IDENTIFIER.test(text)) report(node, raw); }
      else if (readsAsCopy(text)) report(node, raw);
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
