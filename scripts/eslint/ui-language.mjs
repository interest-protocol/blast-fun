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

// A class list is a style sheet's vocabulary, not words on a screen. Our vocabulary and
// Tailwind's collide in one name: `cursor-pointer` and `cursor-not-allowed` are the mouse
// pointer, so `className="flex cursor-pointer"` read as a sentence about our plumbing —
// two words, a banned one among them — and the rule told a trader-facing message to say
// something else about a CSS utility. No guess is needed here either: the POSITION says
// nobody reads these words, exactly as it does for a copy prop.
//
// Every class-list prop in this tree is covered — `className`, `class`, `rowClassName`,
// `triggerClassName`, `itemClass`, `classNames`, `classes` — by reading the END of the
// name, because that is what makes a prop a class list. The trade is named: a prop whose
// name merely ends in those letters would be excused too. No copy key does, and a new one
// that did would be misnamed.
const CLASS_ATTRIBUTE = /class(?:es|name|names)?$/i;
// An object KEY is the other way round, and reading its END hid sentences rather than
// excusing class lists. The same letters are how our own code names a variant, a severity
// or a column: `errorClass` appears 75 times in `apps/workers/src`, `resourceClass` 55
// times in `packages/core/src`, and not one of them is CSS. So a key is a class list only
// where it is spelt the way a class list is ever spelt — `class`, `classes`, or a name
// ending in `className` or `classNames`, which is the prop habit (`rowClassName`) arriving
// through an object. `errorClass`, `assetClass` and `firstClass` are not class lists, and
// neither is a bare `class`: as a KEY that is an asset class or a school class, since React
// spells the attribute `className` — so only the attribute test keeps that spelling.
//
// Two residuals, named rather than left to be discovered, and the second one is LIVE.
//
//   - `{ itemClass: 'flex cursor-pointer' }` reports while `itemClass="flex cursor-pointer"`
//     does not, because one is a contract and the other is a word. `TrendingCoinStrip` is
//     the only component with that prop and no string sits under its key form.
//   - `{ classNames: { title: 'flex cursor-pointer' } }` reports, because a class map
//     reached through a plain object KEY does not get the attribute's contract. This shape
//     is in the tree: sonner's map is built as a value and passed by key,
//     `toastOptions={{ classNames: TOAST_CLASSES }}` in `blast-ui/Toasts.tsx`, with slots
//     `content` and `title`. Its values are `styles.*` today, so nothing reports; an
//     inlined two-token class string there would.
//
// Both are the shouting direction, which is the one to be wrong in: a false alarm is
// answered by the ledger, and a silence is answered by nobody.
const CLASS_KEY = /^classes$|class(?:name|names)$/i;

// `{ className: … }` and `{ ['className']: … }` both promise their value is a class list.
// `{ [className]: … }` promises nothing: the key is whatever that variable holds when it
// runs, and a variable NAMED `className` is not a statement about the key it produces.
// Reading `.name` off a computed key took the identifier's own spelling for the key.
const staticKey = (node) => {
  if (node.computed) {
    return node.key?.type === 'Literal' && typeof node.key.value === 'string'
      ? node.key.value : null;
  }
  return node.key?.name ?? (typeof node.key?.value === 'string' ? node.key.value : null);
};
// The same words reach a class list through a joiner, and its arguments are class lists by
// the function's contract wherever the call sits, so this does not depend on finding the
// attribute above it. These are the two this tree calls, 1,019 times between them. `cn`,
// `twMerge` and `twJoin` were in this list on the strength of being what the same helper
// is called elsewhere, and a review pointed out the obvious: with no call in the tree,
// nothing could tell whether they worked, and this pull request has spent eleven rounds
// deleting patterns that cannot fire. A new joiner is added here with a fixture.
const CLASS_JOINER = new Set(['cx', 'clsx']);
const joinsClasses = (node) => node?.type === 'CallExpression'
  && node.callee?.type === 'Identifier' && CLASS_JOINER.has(node.callee.name);

// A class list reaches the reader through more than an attribute and a bare argument, and
// the first version of this exemption reached only those two. These all still reported,
// which is the same false alarm in the shapes the fix did not cover:
//
//     <List classes={{ row: "gap-2 cursor-pointer" }} />   an object under the attribute
//     cx({ "flex cursor-pointer": open })                   the joiner's object form
//     clsx(["flex cursor-pointer"])                         the joiner's array form
//     { className: "flex cursor-pointer" }                  a plain object's class key
//
// So the question is asked of the whole chain above the string rather than of its holder:
// does anything up there say these words are classes? The walk stops at the first node
// that is not a container, so it cannot wander out of the expression it started in.
const CARRIES_CLASSES = new Set([
  'ConditionalExpression', 'LogicalExpression', 'TemplateLiteral', 'BinaryExpression',
  'TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'AssignmentPattern',
  'ArrayExpression', 'ObjectExpression', 'Property', 'SpreadElement',
  'JSXExpressionContainer',
]);

/**
 * What a JSX attribute says about the string below it. It is the end of the question either
 * way, since nothing above an attribute can make its value a class list.
 *
 * No case for a copy attribute: not one name in COPY_KEY is spelt like a class list, so
 * both tests here already answer false for every one of them. The guard that was here read
 * well and could not fire, which a mutation proved, so it is gone.
 */
const attributeSays = (node, throughObject) => {
  const name = attributeName(node) ?? '';
  return throughObject ? CLASS_KEY.test(name) : CLASS_ATTRIBUTE.test(name);
};

/**
 * What an object key says about its own value: that it is a class list, that someone
 * READS it, or nothing either way. A key that says nothing leaves the question to the
 * nodes further out, which is how a class map's inner keys (`{ row: … }`) work.
 */
function keySays(node) {
  const key = staticKey(node);
  if (key === null) return null;
  if (COPY_KEY.has(key)) return false;
  return CLASS_KEY.test(key) ? true : null;
}

/**
 * Whether anything above this string says its words are class names.
 *
 * A COPY key means someone reads this value, so `{ firstClass: { title: 'Replaying your
 * trades' } }` is a title inside a variant map that happens to be called `firstClass`. But
 * it does NOT end the walk, because a class map's slots are named with exactly those words.
 * Counted in this tree rather than assumed: of the slot names its own class maps use,
 * `heading`, `content` and `title` are in COPY_KEY, while `panel`, `terms`, `list` and
 * `row` are not. So a reader key is remembered and the walk carries on; an ATTRIBUTE that
 * says class map still wins, and an outer class KEY does not — which is what keeps
 * `{ classes: { title: 'The indexer is behind the chain' } }` reported. (The array rule
 * below, not this one, is what keeps `{ classes: [{ title: 'Indexing 101' }] }` reported;
 * they were conflated here until a review separated them.)
 *
 * And an object on the way up changes which test the attribute gets, because a class map is
 * named exactly (`classes`, `classNames`) while a class list prop is named by its ending
 * (`itemClass`): without that, `<Card subclass={{ … }} />` excused everything under it.
 */
function insideClassList(node) {
  const seen = { hops: 0, array: false, reader: false };
  for (let at = node.parent; at; at = at.parent) {
    if (joinsClasses(at)) return true;
    // An attribute is the end of the question either way: `label` is not a class list, and
    // nothing above a JSX attribute can make it one.
    if (at.type === 'JSXAttribute') {
      return !seen.array && seen.hops <= 1 && attributeSays(at, seen.hops > 0);
    }
    if (at.type === 'ArrayExpression') seen.array = true;
    const says = keyVerdict(at, seen);
    if (says !== null) return says;
    if (!CARRIES_CLASSES.has(at.type)) return false;
  }
  return false;
}

/**
 * Notes what this node is for the walk, and answers only where its KEY settles the question.
 *
 * A class map is `{ slot: string }`: ONE level, values that are strings. Two things say
 * this is data instead, and the second follows from the first by the same argument.
 *
 *   - An ARRAY on the way up. `{ classes: ['Indexed funds', 'Stable coins'] }` and
 *     `<Picker classes={[{ name: 'Indexed funds' }]} />` were silent while the name alone
 *     decided. A joiner's array argument is unaffected, because a joiner answers first.
 *   - A SECOND object level. `<Picker classes={{ stable: { label: 'Indexed funds' } }} />`
 *     is not a slot map either, and giving the attribute its say at any depth silenced it.
 *     `{ classes: { a: { b: … } } }` had been silent since before any of this.
 *
 * The hops are counted rather than merely noticed, because the count is also what tells a
 * class list prop (`itemClass="…"`, no hops) from a class MAP (`classes={{ row: '…' }}`,
 * one), which are named by different rules.
 */
function keyVerdict(node, seen) {
  if (node.type !== 'Property') return null;
  const says = keySays(node);
  const nested = seen.hops > 1;
  seen.hops += 1;
  if (says === true) return !seen.reader && !seen.array && !nested;
  seen.reader ||= says === false;
  return null;
}

const attributeName = (node) =>
  node?.type === 'JSXAttribute'
    ? (node.name?.type === 'JSXNamespacedName' ? node.name.name?.name : node.name?.name)
    : null;

// A string's position settles whether anyone reads it, but the string is often not the
// prop's direct child: `label={busy ? 'Indexing…' : 'Live'}` puts a conditional in
// between, and that is the commonest way a status label is written. These node types hand
// a string on to the reader unchanged, so the walk climbs them before asking where it
// landed. Testing the direct parent alone dropped every wrapped label to the word count.
const PASSES_THROUGH = new Set([
  'ConditionalExpression', 'LogicalExpression', 'TemplateLiteral',
  'TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression',
  // `function Badge({ label = 'Indexing…' })` — a default renders like any other value,
  // and climbing it lands on the pattern's own property.
  'AssignmentPattern',
]);
const climbs = (parent) =>
  PASSES_THROUGH.has(parent.type)
  || (parent.type === 'BinaryExpression' && parent.operator === '+');

/**
 * Where this string sits: 'jsx' where it is RENDERED (a copy attribute, or between tags),
 * 'prop' for an object key, 'class' where it is a class list nobody reads, else null.
 *
 * What it cannot see is one family: a class list that reaches the attribute through
 * something the walk cannot follow, so the string lands where the position says nothing
 * and the sentence test decides. Following any of them would need scope analysis.
 *
 *     const c = cx('flex cursor-pointer');  <div className={c} />   a variable
 *     <Tab className={(s) => s.on ? 'tab cursor-default' : 'tab cursor-pointer'} />
 *     ['flex cursor-pointer', extra].join(' ')
 *     function row(on) { return on ? 'row cursor-pointer' : 'row cursor-default'; }
 *     useMemo(() => 'flex cursor-pointer', [])    String('flex cursor-pointer')
 *     el.className = 'flex cursor-pointer';
 *
 * The function-valued attribute is the one to watch, because Base UI invites it. None of
 * these holds a two-token `cursor` string in this tree today; each would be reported, and
 * the answer is the ledger or a joiner call, not a wider walk.
 */
function copyPosition(node) {
  if (insideClassList(node)) return 'class';
  let child = node;
  while (child.parent && climbs(child.parent)) child = child.parent;
  const parent = child.parent;
  const holder = parent?.type === 'JSXExpressionContainer' ? parent.parent : parent;
  const attribute = attributeName(holder);
  if (attribute) return COPY_KEY.has(attribute) ? 'jsx' : null;
  // `<p>{busy ? 'Indexing…' : 'Live'}</p>` renders between the tags, exactly as JSXText
  // does, so it is copy by position for the same reason — no key needed. Leaving this
  // out was the same shallowness as testing only a prop's direct child: the commonest
  // status label simply moved one node over and passed.
  if (holder?.type === 'JSXElement' || holder?.type === 'JSXFragment') return 'jsx';
  if (holder?.type === 'Property') {
    // The same reader as the class walk: `{ [label]: … }` is not a copy prop either.
    return COPY_KEY.has(staticKey(holder)) ? 'prop' : null;
  }
  return null;
}

const LABEL_WORD = /^[A-Z][a-z]+[.\u2026!?:]*$/;
/** Words as a reader sees them: whitespace-separated tokens with letters in them. */
export const letterWords = (text) =>
  text.split(/\s+/).filter((word) => /[A-Za-z]{2,}/.test(word)).length;

export const plainText = (text) => text.replace(/\s+/g, ' ').trim();

// What the string IS, asked of the whole string.
//
// A previous version held six patterns for paths, URLs, query strings, member chains and
// calls. Each matched a FRAGMENT, and asking them of a whole string switched off the
// sentence around one URL or one `(`. Anchoring them to whitespace-free strings fixed that
// and made all six DEAD, which a review proved by deleting them with every test still
// green: a string with no whitespace has at most one word, so only `LABEL_WORD` can call
// it copy, and no path or URL has that shape. They are gone rather than kept as decoration.
//
// What is left are two shapes that really do appear inside a multi-word string and are
// never trader copy. Both are matched by an unambiguous token, not by a fragment that
// ordinary prose also contains — `100% indexed` must stay copy.
// A package specifier was in this list too, until the same reachability question was
// asked of it: it has no whitespace, so it can never get past the word count either. One
// pattern that cannot fire is a comment pretending to be a check.
const NOT_COPY = [
  /\bvar\(--/, /\bcalc\(/,            // a CSS value naming a custom property
];
// A CSS declaration (`cursor: pointer`) has whitespace by nature, so it is asked of every
// string. The gate used to be LENGTH, which called any short declaration-shaped string
// CSS: `note: indexing delayed` is three words, so it was excused — failing open in the
// one direction that matters.
//
// There is an exact gate available instead of a guess. Our vocabulary meets real CSS in
// exactly one word: `cursor` is both a CSS property and a CSS value, and no other word of
// ours is either. So a declaration is excused only when every plumbing word in it is
// `cursor` — `cursor: pointer`, `transition: cursor 0s`. A declaration-shaped string
// holding any other word of ours is a sentence with a label on the front.
const ALL_WORDS = new RegExp(WORD.source, 'gi');
const cssDeclaration = (text) =>
  /^[a-z-]+:\s/.test(text)
  && (text.match(ALL_WORDS) ?? []).every((word) => /^cursors?$/i.test(word));

/**
 * A string reads as copy when it reads as a sentence or a label. This is for a string
 * whose POSITION does not already settle it: a bare literal, and a copy prop, which
 * carries both a sentence a trader reads and a code only the wire sees (`reason:
 * 'indexer-lag'`). An identifier has no spaces in it; copy is capitalised or longer.
 */
export function readsAsCopy(text) {
  if (cssDeclaration(text)) return false;
  if (NOT_COPY.some((rule) => rule.test(text))) return false;
  return letterWords(text) >= 2 || LABEL_WORD.test(text);
}

/**
 * Every leaf operand of a `+` chain.
 *
 * The chain reports the whole value and its operands go quiet, so a sentence is quoted
 * once and in full. Judging the operands instead quoted a fragment:
 * `"indexer is" + " behind"` reported `indexer is`, which is not what anybody reads.
 *
 * EVERY operand, not only the static ones. Silencing just the static leaves left a
 * template with an expression in it free to report the same sentence a second time:
 * a chain holding `"Updated "` and a template `${n} checkpoint ago` spoke once for the
 * chain and once for the template, and a trader sees one sentence.
 */
function chainParts(node) {
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    return [...chainParts(node.left), ...chainParts(node.right)];
  }
  return [node];
}

/**
 * The text of a `+` chain: its static operands, with a space where a run-time one sits.
 *
 * A space is what a run-time operand contributes to the reading: it separates the text
 * around it, exactly as a template literal's `${…}` does. Joining ALL the static operands
 * with a space instead was wrong in the other direction — it separated two that are
 * adjacent, so `"check" + "point is behind by " + n` read as `check point…` and the word
 * was gone again. Only a real gap makes a gap.
 */
function chainText(node) {
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    return chainText(node.left) + chainText(node.right);
  }
  // A template operand is text too, whether or not it interpolates. Asking instead for
  // "the value of a fully static chain" made one of these a space and reported nothing:
  // `"indexer " + `lag ${seconds}s`` said nothing while the same words written as one
  // template reported. Its quasis are its text and `${…}` is its gap, which is what
  // `templateText` already does.
  if (node.type === 'TemplateLiteral') return templateText(node);
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  return ' ';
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
    /** Whether text holding a banned word is read by a trader in this position. */
    const reads = (node, text) => {
      const position = copyPosition(node);
      // Under a JSX attribute, or between tags, the value is rendered, so a hyphen does
      // not make it a code: `label="re-indexing"` is still a word on screen. Under an
      // object key the same name also carries a code only the wire sees (`reason:
      // 'indexer-lag'`), and only there does an identifier shape excuse it.
      //
      // That is not universal, and the cost is named rather than hidden: three copy-key
      // ATTRIBUTES in this tree do carry a code or an id (`reason={… 'guest_save_failed'}`,
      // `heading="pf-rewards"`). None holds a plumbing word, so none reports today. If one
      // ever does, the report is correct about the prop name and the fix is to rename it.
      if (position === 'jsx') return true;
      if (position === 'prop') return !IDENTIFIER.test(text);
      // A class list is read by the style sheet, not by a trader.
      if (position === 'class') return false;
      // Where the position settles nothing, the sentence test decides.
      return readsAsCopy(text);
    };
    // The operands a reporting chain has already spoken for. One per file, because
    // `create` runs once per file, and a chain is always visited before its operands.
    const covered = new Set();
    /**
     * Reports this text if a trader reads it, and says whether it did — which the chain
     * needs: a chain speaks for its operands only when it has spoken.
     *
     * The chain needs that answer and not a guess at it. Asking instead "does the operand
     * hold a banned word" was a hole: `'checkpoint' + ' reached'` holds one in the left
     * operand, that operand alone is one lower-case word and so reports nowhere, and the
     * chain stood down on its account. Nothing reported at all.
     */
    const report = (node, raw) => {
      const text = plainText(raw);
      if (!WORD.test(text)) return false;
      if (exempt && allowed.has(`${file}:${text}`)) return false;
      if (!reads(node, text)) return false;
      context.report({ node, messageId: 'plumbing', data: { text } });
      return true;
    };
    return {
      // Copy, by construction: its position decides it and no heuristic is consulted.
      JSXText(node) {
        report(node, node.value);
      },
      // `"check" + "point"` holds the word in neither operand and in the whole, so a `+`
      // chain is asked about as one value, once, at the top — `a + b + c` nests as
      // `(a + b) + c`, and judging the inner pair too reports one sentence twice.
      //
      // When the chain reports, its operands go quiet, because the value on screen is the
      // whole sentence and that is what the message should quote. A first version had
      // this the other way round and asked only whether an operand HELD a banned word:
      // `"checkpoint" + " is behind"` then reported nowhere, since the chain stood down
      // for an operand that was one lower-case word and never copy by itself.
      //
      // A second version judged only a chain that is static all through, and a review
      // showed that gave the word back: one `+ n` anywhere made the whole chain invisible,
      // so `"checkpoint" + " is behind by " + n` reported nothing — even rendered between
      // tags. A run-time operand is not a reason to stop reading; it is a gap in the text,
      // exactly like a template literal's `${…}`, and `chainText` treats it the same way.
      BinaryExpression(node) {
        if (node.operator !== '+') return;
        if (node.parent?.type === 'BinaryExpression' && node.parent.operator === '+') return;
        if (!report(node, chainText(node))) return;
        for (const part of chainParts(node)) covered.add(part);
      },
      Literal(node) {
        if (typeof node.value !== 'string') return;
        if (covered.has(node)) return;
        report(node, node.value);
      },
      TemplateLiteral(node) {
        if (covered.has(node)) return;
        report(node, templateText(node));
      },
    };
  },
};
