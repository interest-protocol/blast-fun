import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { git } from './eslint/git-env.mjs';
import ledger from './eslint/docs-unreachable-ledger.json' with { type: 'json' };

// A document an agent cannot reach is a document an agent will not read. It still rots,
// and a stale spec teaches the next agent something false. Reachable means: a root
// instruction file or a tracked source file names it, or a chain of links leads to it.
//
// Roots are the files something other than a link brings to an agent: the instruction
// files, the top-level README, every SKILL.md (a skill is entered through the Skill tool)
// and the pull request template, which GitHub and agents both reach by convention.
// A destination may hold balanced brackets (CommonMark 6.3) — `docs/plan(v2).md` — and
// stopping at the first `)` read it as `docs/plan(v2`, so the real file was never checked
// and a broken link went unseen. An angle-bracketed destination is taken whole, since
// that is what the brackets are for.
const LINK = /\[[^\]]*\]\(\s*(?:<([^>]*)>|((?:[^()\s>]|\([^()\s]*\))+))/g;
// Reference-style links, whose target sits in a definition line of its own:
//   [Guide][guide]
//   [guide]: docs/new-guide.md
// Without these a document reached only by reference looked unreachable and needed a
// ledger entry it had not earned. The LABEL is captured as well as the target, because a
// definition on its own renders nothing: `[unused]: docs/orphan.md` with no `[unused]`
// anywhere would otherwise make an orphan look reachable and let it out of the ledger.
// The destination may sit on the line after the label (CommonMark 4.7), and a definition
// written that way matched nothing, so a document reached only through it looked
// unreachable and wanted a ledger entry it had not earned.
const LINK_DEFINITION =
  /^[ \t]{0,3}\[([^\]]+)\]:[ \t]*(?:\r?\n[ \t]*)?<?([^>\s]+)>?/gm;
// A label in use: a full reference (`[Guide][guide]`), a collapsed one (`[guide][]`) or a
// shortcut (`[guide]`). The lookahead keeps an inline link's text and a definition's own
// label out: those are followed by `(` or `:`.
const REFERENCE_USE = /\[([^\]]*)\]\[([^\]]*)\]|\[([^\]]+)\](?![([:])/g;
// Labels match case-insensitively, with runs of whitespace collapsed (CommonMark 4.7).
const label = (text) => text.trim().replace(/\s+/g, ' ').toLowerCase();
// The ledger names every orphan, so counting it as a mention would make this check
// vacuous: each ledgered file would look reachable through the ledger itself.
const LEDGER_PATH = 'scripts/eslint/docs-unreachable-ledger.json';
// What the ledger holds today. Lower it when entries go; never raise it quietly.
const CEILING = 79;

// Anchored on the repo, not the shell's directory: run from apps/web, a check that
// resolves paths against the working directory scans nothing and passes.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const tracked = git(['ls-files'], { cwd: ROOT })
  .split('\n').filter(Boolean);
const docs = tracked.filter((file) => file.endsWith('.md'));

function read(file) {
  try {
    return readFileSync(join(ROOT, file), 'utf8');
  } catch {
    return '';
  }
}

const isRoot = (file) => /(^|\/)(AGENTS|CLAUDE)\.md$/.test(file)
  || /(^|\/)SKILL\.md$/.test(file)
  || file === 'README.md'
  || file === '.github/pull_request_template.md';

/** Documents named outright by a tracked source file, CI job or package manifest. */
function namedBySource() {
  const named = [];
  const sources = tracked.filter((file) => !file.endsWith('.md') && file !== LEDGER_PATH);
  for (const file of sources) {
    const text = read(file);
    if (!text) continue;
    named.push(...docs.filter((doc) => text.includes(doc)));
  }
  return named;
}

/** Every reference label this document actually uses. */
function usedLabels(text) {
  const used = new Set();
  for (const [, inner, full, shortcut] of text.matchAll(REFERENCE_USE)) {
    // A collapsed reference has an empty second pair, so its label is the text itself.
    const name = full === undefined ? shortcut : (full || inner);
    if (name) used.add(label(name));
  }
  return used;
}

/** The documents one document links to. */
function documentLinks(file) {
  const base = dirname(file);
  const targets = [];
  const text = read(file);
  const used = usedLabels(text);
  // Where a label is defined twice, the FIRST definition is the one that renders
  // (CommonMark 4.7). Taking both counted a target the document does not actually reach,
  // which could let an orphan out of the ledger.
  const first = new Map();
  for (const [, name, target] of text.matchAll(LINK_DEFINITION)) {
    const key = label(name);
    if (!first.has(key)) first.set(key, target);
  }
  const definitions = [...first]
    .filter(([key]) => used.has(key))
    .map(([, target]) => target);
  const inline = [...text.matchAll(LINK)].map((match) => match[1] ?? match[2]);
  for (const raw of [...inline, ...definitions]) {
    const link = raw.split('#')[0].trim();
    // `http-cache.md` is a file, not a URL: test for a scheme, not a prefix.
    if (!link || /^[a-z][a-z0-9+.-]*:/i.test(link) || link.startsWith('//')) continue;
    // A root-absolute link does not resolve from the repository the way it reads: `/docs/x.md`
    // is the filesystem root. It is kept here, rather than dropped, so it is reported.
    targets.push({ link, target: normalize(join(base, link.replace(/^\//, ''))), rooted: link.startsWith('/') });
  }
  return targets;
}

/** The documents one document links to. */
function linksFrom(file) {
  return documentLinks(file)
    .filter(({ target }) => docs.includes(target))
    .map(({ target }) => target);
}

let cached;
function reachable() {
  if (cached) return cached;
  const seen = new Set();
  const queue = [...docs.filter(isRoot), ...namedBySource()];
  while (queue.length) {
    const current = queue.pop();
    if (seen.has(current)) continue;
    seen.add(current);
    queue.push(...linksFrom(current));
  }
  cached = seen;
  return seen;
}

test('every document is reachable, or ledgered while it waits to be linked or deleted', () => {
  const seen = reachable();
  const orphans = docs.filter((file) => !seen.has(file) && !ledger.includes(file));
  assert.deepEqual(orphans, [],
    'unreachable document(s). Link them from a README or AGENTS.md, or delete them:\n  '
    + orphans.join('\n  '));
});

test('every link to a document resolves, so this checks links and not only reachability', () => {
  // Reachability alone passed while a link was broken: a target that does not exist was
  // dropped before anything looked at it, and its document then showed up as an orphan
  // somewhere else entirely, or sat in the ledger looking deliberate.
  const broken = [];
  for (const file of docs) {
    for (const { link, target, rooted } of documentLinks(file)) {
      if (!link.endsWith('.md') && !/\.md$/.test(target)) continue;
      if (rooted) broken.push(`${file} -> ${link} (root-absolute: write it relative)`);
      else if (!tracked.includes(target)) broken.push(`${file} -> ${link} (no such file)`);
    }
  }
  assert.deepEqual(broken, [], `broken document link(s):\n  ${broken.join('\n  ')}`);
});

test('a reference definition nothing uses is not a link', () => {
  // `[unused]: docs/orphan.md` renders nothing. Counting it made an orphan look reachable
  // through a definition no reader can follow, which let it out of the ledger.
  assert.deepEqual([...usedLabels('See [Guide][guide] and [other].')], ['guide', 'other']);
  assert.deepEqual([...usedLabels('[guide][]')], ['guide'], 'a collapsed reference is a use');
  assert.deepEqual([...usedLabels('[A  Guide][The   Label]')], ['the label'],
    'a label matches with its whitespace collapsed and its case folded');
  assert.deepEqual([...usedLabels('[Guide](docs/x.md)\n[unused]: docs/orphan.md')], [],
    'an inline link\u2019s text and a definition\u2019s own label are not uses');
});

test('the ledger is capped, so an orphan cannot be parked indefinitely', () => {
  // 79 of 142 documents were ledgered, with nothing stopping the eightieth. A ceiling is
  // what makes "only shrinks" true rather than merely written in a test name.
  assert.ok(ledger.length <= CEILING,
    `the ledger holds ${ledger.length} entries, over its ceiling of ${CEILING}. Link the`
    + ' document or delete it; lower the ceiling when entries go, never raise it quietly.');
});

test('the ledger only shrinks: sorted, no duplicates, every entry still tracked and still unreachable', () => {
  assert.deepEqual(ledger, [...ledger].sort(), 'keep docs-unreachable-ledger.json sorted');
  assert.equal(new Set(ledger).size, ledger.length, 'no duplicate ledger entries');
  const seen = reachable();
  for (const file of ledger) {
    assert.ok(docs.includes(file), `${file} is gone: remove it from docs-unreachable-ledger.json`);
    assert.ok(!seen.has(file), `${file} is reachable now: remove it from docs-unreachable-ledger.json`);
  }
});
