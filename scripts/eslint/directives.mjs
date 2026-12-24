// How we know nobody has switched one of our own ESLint rules off with an inline comment.
//
// Five versions of this read the source themselves, and a review walked past every one.
// Two regexes let a string holding `/* eslint x` open a comment that was not a comment,
// swallowing a REAL directive below it. A hand-written scanner that tracked strings,
// templates and regexes fixed that and then disagreed with the grammar in three more
// places: a regex inside a template hole miscounted the hole's braces, a regex after
// `return` read as division, and JSX text holding `1/*2` opened a block comment. Calling
// `@typescript-eslint/parser` directly fixed those and broke something worse: with no
// file path the parser assumes TSX, while ESLint picks the grammar from the extension, so
// in any of 670 `.ts` files `<T> /* eslint-disable */ b </T>/g` is a cast with a real
// comment to ESLint and a JSX element with no comment to us. Every one failed OPEN.
//
// The lesson is written down in `mentions` below, and it kept being true: a guard that
// re-reads someone else's grammar has to agree with it everywhere, and only has to
// disagree once. There is no amount of care that makes a copy of JavaScript's grammar
// agree with ESLint's, because the grammar is not the only input — the file's own
// configuration is.
//
// So nothing here reads the source. ESLint lints the file under its own config and hands
// over what it found: `getDisableDirectives` for the disables, and `applyInlineConfig`
// for `/* eslint rule: "off" */` config comments, whose rule names ESLint has already
// decoded. That last part matters on its own: ESLint parses a config comment's body as
// JSON, so `"blast-text/ui-language"` names our rule while the comment's text does
// not contain `blast-text/` at all. Reading the text could never have caught it.
//
// And then a sixth version did it again, in the one place left: the RULE LIST. Asking
// `value.trim() === ''` for "is this a blanket disable" is a re-reading of a grammar
// ESLint owns, and it disagreed — `/* eslint-disable , */` is a blanket disable to
// ESLint, which runs the list through `parseListConfig`, splitting on commas, stripping a
// matching quote pair and DROPPING empty names. So are `""`, `''` and `,,`. Verified
// against the repository's own configuration: ESLint put `blast-text/ui-language` in
// `suppressedMessages` for every one of them while this guard called the file clean.
// So that question goes to ESLint too, through the very parser ESLint uses for it.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigCommentParser } from '@eslint/plugin-kit';
import { ESLint, Linter } from 'eslint';

// One list, because the extensions a file may have and the patterns ESLint needs to match
// it are the same fact twice. Flat config applies a bare `**/*` only to the default
// extensions, so every other one needs naming, and a pattern missing here is a file this
// guard silently declines to read.
export const SOURCE_EXTENSIONS = ['ts', 'tsx', 'mts', 'cts', 'mjs', 'cjs', 'js', 'jsx'];
export const SOURCE = new RegExp(`\\.(?:${SOURCE_EXTENSIONS.join('|')})$`);
const FILES = SOURCE_EXTENSIONS.map((extension) => `**/*.${extension}`);

// A directive's keyword is `eslint` in every spelling ESLint honours, and ESLint reads
// the keyword from raw comment text with no escape decoding, so a file whose text lacks
// this substring cannot hold one. It only ever skips files that provably have none —
// ESLint decides every other file — and it is what keeps this cheap enough to run over
// the whole tree.
const COULD_HOLD = 'eslint';

// Anchored on the repository, not the shell's directory, and on the SAME directory for
// both. They disagree by default: `new ESLint()` walks up to find the configuration file,
// while `new Linter()` matches `files` against `process.cwd()`. Run from `apps/web`,
// every absolute path handed in sits outside the Linter's base path — and a file outside
// it is DECLINED, with nothing parsed, which is the failure the next function guards.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const eslint = new ESLint({ cwd: ROOT });
const linter = new Linter({ cwd: ROOT });

// Whether a disable's rule list names no rule, decided by the same call the linter makes:
// `Object.keys(parseListConfig(value))`, and empty means every rule.
//
// An earlier attempt asked ESLint end to end instead — a canary rule reported on every
// line, read back out of `getSuppressedMessages()`, so that a suppressed canary meant a
// blanket. That works and it misses a case: a blanket disable with nothing left to
// suppress, on a file's last line or as a trailing `/* eslint-disable */`. The directive
// is still there, and one added line makes it bite.
const comments = new ConfigCommentParser();
const namesNoRule = (value) => Object.keys(comments.parseListConfig(value)).length === 0;

/**
 * What a file does to rules inline: a blanket disable, and the rules it names.
 *
 * `blanket` is ESLint's own answer, through ESLint's own rule-list parser, and `named` is
 * ESLint's own rule-list text for each directive plus the decoded rule names from each
 * config comment. Nothing here parses a comment.
 *
 * Throws rather than answering when ESLint did not read the text handed in: a parse error,
 * a processor standing between the file and what ESLint lints, or a file the Linter
 * declined. None of those can be hiding one of our findings — a file with a fatal error
 * has no rules run on it at all — but a scan that passes quietly over a file it could not
 * read is how a scan starts missing things, and this one has done it before.
 */
export async function ruleControls(file, source, seam = {}) {
  // The two instances are swappable so the two throws below can be reached from a test:
  // both of them guard against this module and ESLint disagreeing about which file is
  // being read, and neither is reachable while the module's own pair agree. Nothing in
  // the repository passes a seam.
  const client = seam.eslint ?? eslint;
  const engine = seam.linter ?? linter;
  if (!source.includes(COULD_HOLD)) return { blanket: false, named: [] };
  const config = await client.calculateConfigForFile(file);
  // An ignored file has no configuration at all. ESLint runs no rule on it, so it cannot
  // be hiding one of our findings — but reading `config.languageOptions` off nothing
  // throws a TypeError that names no file, which is a worse way to learn that.
  if (!config) return { blanket: false, named: [] };
  // A processor lints something other than the file's own text, so this guard would be
  // reading a different document from the one ESLint checks. None is configured for these
  // extensions today; if one ever is, that has to be a loud failure and not a quiet one.
  if (config.processor) {
    throw new Error(`${file} is linted through a processor, so reading its raw text says`
      + ' nothing about what ESLint honours in it.');
  }
  // Taken before the run, because the question below is whether THIS call parsed anything.
  const previous = engine.getSourceCode();
  const messages = engine.verify(source, [{
    files: FILES,
    languageOptions: config.languageOptions,
    // Off because an unused disable is somebody else's problem, and reporting it here
    // would make this throw on files that lint cleanly.
    linterOptions: { reportUnusedDisableDirectives: 'off' },
  }], { filename: file });
  // The text ESLint read has to be the text handed in, which is a stronger question than
  // "did it return something". When a file sits outside the Linter's base path, `verify`
  // returns one warning and parses nothing — and it returns BEFORE the place that clears
  // the last source code, so `getSourceCode()` hands back the PREVIOUS file. A `!code`
  // check cannot catch that: only the first file of a run could ever be null, and every
  // later one would be answered with whatever was read before it.
  //
  // It cannot happen while both base paths above agree, and the "same answer from any
  // directory" test is what holds them together. This is here so that if they ever come
  // apart again the failure is loud instead of a file reading as another file.
  //
  // Asked by identity and not by text. Comparing the text looked equivalent and was not:
  // two files can hold the same text and still be different questions — the same line is a
  // cast in a `.ts` file and an element in a `.tsx` one — so a stale read of one would have
  // answered about the other, and a byte-order mark, which `SourceCode.text` has stripped,
  // read as a file ESLint could not read at all. A parse makes a new object every time.
  const code = engine.getSourceCode();
  if (!code || code === previous) {
    const why = messages.map((message) => message.message).join('; ') || 'it read another file';
    throw new Error(`ESLint did not read ${file}: ${why}`);
  }
  const { directives } = code.getDisableDirectives();
  const { configs } = code.applyInlineConfig();
  return {
    blanket: directives.some(({ type, value }) => type.startsWith('disable') && namesNoRule(value)),
    named: [
      ...directives.map(({ value }) => value),
      ...configs.flatMap(({ config: inline }) => Object.keys(inline?.rules ?? {})),
    ],
  };
}

/**
 * Whether a rule list or rule name refers to one of our rules, asked WITHOUT parsing it.
 *
 * Parsing names is how an earlier version of this guard was walked past: the quotes were
 * kept, so the spelling ESLint's own "Configure Rules" page uses for a plugin rule —
 * `/* eslint "example/rule": "off" *\/` — silenced our rule while the guard stayed quiet.
 * Single quotes, a JSON object body and a quoted name on a later line went the same way.
 *
 * The lesson generalises past quoting, and this file is four versions of it: a guard that
 * re-reads someone else's grammar has to agree with it everywhere, and only has to
 * disagree once. So this asks the one question needing no grammar — does our plugin's
 * prefix appear in this text at all — over whatever ESLint handed us whole. ESLint has
 * already cut the `-- reason` off a rule list, so a rule named only in a reason is not
 * reported, which matches what ESLint actually does.
 */
export function mentions(text, plugin) {
  return new RegExp(`(?:^|[^\\w-])${plugin}/`).test(text);
}
