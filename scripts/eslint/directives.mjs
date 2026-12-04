// How we know nobody has switched one of our own ESLint rules off with an inline comment.
//
// Four versions of this read the source themselves, and a review walked past every one.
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

const eslint = new ESLint();
const linter = new Linter();

/**
 * What a file does to rules inline: a blanket disable, and the rules it names.
 *
 * `blanket` is ESLint's own answer — an empty rule list on a disable — and `named` is
 * ESLint's own rule-list text for each directive plus the decoded rule names from each
 * config comment. Nothing here parses a comment.
 *
 * Throws when ESLint cannot parse the file. Such a file gets a fatal error and no rules
 * run on it, so it cannot be hiding one of our findings — but a scan that passes quietly
 * over a file it could not read is how a scan starts missing things.
 */
export async function ruleControls(file, source) {
  if (!source.includes(COULD_HOLD)) return { blanket: false, named: [] };
  const config = await eslint.calculateConfigForFile(file);
  const messages = linter.verify(source, [{
    files: FILES,
    languageOptions: config.languageOptions,
    // Off because an unused disable is somebody else's problem, and reporting it here
    // would make this throw on files that lint cleanly.
    linterOptions: { reportUnusedDisableDirectives: 'off' },
  }], { filename: file });
  const code = linter.getSourceCode();
  if (!code) {
    const why = messages.map((message) => message.message).join('; ');
    throw new Error(`ESLint could not read ${file}: ${why}`);
  }
  const { directives } = code.getDisableDirectives();
  const { configs } = code.applyInlineConfig();
  return {
    blanket: directives.some(({ type, value }) => type.startsWith('disable') && value.trim() === ''),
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
