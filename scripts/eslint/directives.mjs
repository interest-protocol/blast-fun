// Finding the ESLint directives in a source file, which is how we know nobody has
// switched one of our own rules off inline.
//
// This used to be two regexes over the raw text, and both reviewers found the same hole:
// a string containing `/* eslint x` opens a comment that is not a comment, and the match
// then runs to the next `*/` — swallowing a REAL directive below it. That direction fails
// OPEN, which is the one that matters. The mirror image, a directive quoted inside a
// string being reported as real, only fails closed.
//
// So the comments are found by scanning once, in order, tracking what we are inside:
// a string, a template, a line comment, a block comment, or code. That is the smallest
// thing that knows a `/*` inside quotes is not a comment, and it is the same lesson as
// the rest of this PR — read the construct, do not pattern-match its text.
//
// A regular-expression literal can also contain `/*`, and `/` is ambiguous in JavaScript
// without a parser. We resolve it the way every lexer does: a `/` begins a regex only
// where a value cannot already have ended, judged from the last significant character.

const LINE_ENDS = '\n\r\u2028\u2029';
const QUOTE = /["'`]/;
const SPACE = /\s/;

/** Past the end of a line comment's text. */
const lineEnd = (source, from) => {
  let i = from;
  while (i < source.length && !LINE_ENDS.includes(source[i])) i += 1;
  return i;
};

/**
 * The comment starting at this position, with the index just past it, or null.
 *
 * An unterminated block comment runs to the end of the file, which is what a parser does
 * too — and returning nothing there would lose a directive rather than report it.
 */
function commentAt(source, i) {
  if (source[i] !== '/') return null;
  if (source[i + 1] === '/') {
    const end = lineEnd(source, i + 2);
    return { comment: { block: false, body: source.slice(i + 2, end) }, next: end };
  }
  if (source[i + 1] !== '*') return null;
  const found = source.indexOf('*/', i + 2);
  const stop = found === -1 ? source.length : found;
  return { comment: { block: true, body: source.slice(i + 2, stop) }, next: stop + 2 };
}

/** Every comment in a source file, as { block, body }. */
export function comments(source) {
  const found = [];
  let i = 0;
  let previous = '';
  while (i < source.length) {
    const char = source[i];
    const here = commentAt(source, i);
    if (here) {
      found.push(here.comment);
      i = here.next;
    } else if (QUOTE.test(char)) {
      i = skipQuoted(source, i, char, found);
      previous = char;
    } else if (char === '/' && regexCanStart(previous)) {
      i = skipRegex(source, i);
      previous = '/';
    } else {
      if (!SPACE.test(char)) previous = char;
      i += 1;
    }
  }
  return found;
}

/**
 * Past the closing quote, honouring escapes and a template's `${ … }` holes.
 *
 * `found` is passed down because a hole is ordinary code: `` `a ${/* eslint-disable *\/ y}` ``
 * holds a comment that ESLint honours, and skipping the hole wholesale lost it. That
 * direction fails open, so the hole is walked rather than jumped.
 */
function skipQuoted(source, start, quote, found) {
  let i = start + 1;
  while (i < source.length) {
    const char = source[i];
    if (char === '\\') {
      i += 2;
    } else if (char === quote) {
      return i + 1;
    } else if (quote === '`' && char === '$' && source[i + 1] === '{') {
      i = skipBraced(source, i + 1, found);
    } else {
      i += 1;
    }
  }
  return i;
}

/** Past a template hole, which may itself hold strings, templates and comments. */
function skipBraced(source, start, found) {
  let depth = 0;
  let i = start;
  while (i < source.length) {
    const char = source[i];
    const here = commentAt(source, i);
    if (QUOTE.test(char)) {
      i = skipQuoted(source, i, char, found);
    } else if (here) {
      found.push(here.comment);
      i = here.next;
    } else {
      if (char === '{') depth += 1;
      if (char === '}') depth -= 1;
      i += 1;
      if (char === '}' && depth === 0) return i;
    }
  }
  return i;
}

/** Past a regular-expression literal, including a character class holding `/`. */
function skipRegex(source, start) {
  let i = start + 1;
  let inClass = false;
  while (i < source.length) {
    const char = source[i];
    if (char === '\\') {
      i += 2;
    } else if (LINE_ENDS.includes(char)) {
      return i;
    } else {
      if (char === '[') inClass = true;
      if (char === ']') inClass = false;
      if (char === '/' && !inClass) return i + 1;
      i += 1;
    }
  }
  return i;
}

const VALUE_END = /[\w$)\]'"`]/;
const regexCanStart = (previous) => previous === '' || !VALUE_END.test(previous);

// ESLint ends a directive's rule list at whitespace, two or more dashes, whitespace.
// Cutting at any `--` instead hides a rule behind an option string that contains one.
const REASON = /\s--+\s/;
const KIND = /^\s*(eslint-disable(?:-next-line|-line)?|eslint)(?![\w-])([\s\S]*)$/;

/**
 * The rules a directive body names, for deciding whether it names ANY.
 *
 * Quotes are stripped because ESLint strips them, and `rule: "off"` keeps only the rule,
 * because that is a config comment's shape. This tells a bare disable from a targeted one
 * — never whether one of OUR rules is named, which is what `mentions` is for and why
 * that reads no names at all.
 */
export function ruleNames(body) {
  return body.split(REASON)[0]
    .split(',')
    .map((part) => part.trim()
      .replace(/^[{[]/, '')
      .replace(/\s*:[\s\S]*$/, '')
      .replace(/^['"`]|['"`]$/g, '')
      .trim())
    .filter(Boolean);
}

/**
 * Whether a directive refers to one of our rules, asked WITHOUT parsing names.
 *
 * Parsing them is how this guard was walked past: the quotes were kept, so the spelling
 * ESLint's own documentation uses for a plugin rule in a config comment —
 * `/* eslint "example/rule": "off" *\/` — silenced our rule while the guard stayed
 * quiet. Single quotes, a JSON object body and a quoted name on a later line went the
 * same way.
 *
 * The lesson generalises past quoting: a guard that re-reads someone else's grammar has
 * to agree with it everywhere, and only has to disagree once. So this asks the one
 * question needing no grammar — does our plugin's prefix appear in this directive at
 * all — over the whole body, reason included. A reason that names our rule is then
 * reported too, which is the right way for this to be wrong.
 */
export function mentions(body, plugin) {
  return new RegExp(`(?:^|[^\\w-])${plugin}/`).test(body);
}

/** Every rule-silencing directive in a file, as { kind, body, rules }. */
export function directives(source) {
  const found = [];
  for (const { body } of comments(source)) {
    const match = KIND.exec(body);
    if (match) found.push({ kind: match[1], body: match[2], rules: ruleNames(match[2]) });
  }
  return found;
}
