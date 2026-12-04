// Finding the ESLint directives in a source file, which is how we know nobody has
// switched one of our own rules off inline.
//
// Three versions of this read the source text themselves, and every one of them was
// walked past. Two regexes let a string containing `/* eslint x` open a comment that was
// not a comment, swallowing a REAL directive below it. A hand-written scanner that
// tracked strings, templates and regexes fixed that and then disagreed with the grammar
// in three more places: a regex inside a template hole (`${/[{]/.test(x)}`) miscounted
// the hole's braces, a regex after `return` was read as division, and JSX text holding
// `1/*2` opened a block comment that ran to the next `*/`. Each one failed OPEN.
//
// That is the lesson this PR keeps relearning, written down below in `mentions`: a guard
// that re-reads someone else's grammar has to agree with it everywhere, and only has to
// disagree once. JavaScript's grammar is not re-readable by hand — `/` alone needs the
// parser's token context — so the comments come from the parser the repo already lints
// with. It agrees with ESLint by construction, because it is what ESLint uses.
import { parseForESLint } from '@typescript-eslint/parser';

// A directive's body always begins with the literal text `eslint`, and comment text is
// never escape-processed, so a file without that substring anywhere cannot hold one. This
// only ever skips files that provably have no directive; the parser decides every other
// file. It is what keeps this cheap enough to run over the whole tree.
const COULD_HOLD = 'eslint';

// JSX on, because comments are lexical and this one setting parses every tracked source
// file in the tree today. The exception it does not cover is a TypeScript `<T>x` cast,
// which is an element in TSX and a cast in TS, so a file using one would throw here
// rather than be read wrongly. A second mode for a file that does not exist is a branch
// no test can reach, so it is not here; whoever adds the first such file sees the throw.
const PARSE = { comment: true, jsx: true, sourceType: 'module', loc: false, range: false };

/**
 * Every comment in a source file, as { body }: its text, with no delimiters around it.
 *
 * Throws when the source does not parse. A file ESLint cannot parse is a file it reports
 * a fatal error for and runs no rules on, so it cannot be hiding one of our findings —
 * but a scan that passes quietly over a file it could not read is how a scan starts
 * missing things, so this says so instead.
 */
export function comments(source) {
  if (!source.includes(COULD_HOLD)) return [];
  const { ast } = parseForESLint(source, PARSE);
  return ast.comments.map(({ value }) => ({ body: value }));
}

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
