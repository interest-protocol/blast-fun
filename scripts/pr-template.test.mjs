import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// Three AGENTS.md rules ask for a line in every pull request. In a 27-run measurement of
// this repository, those lines appeared 1 time out of 18 runs that had the rules in
// context, and 0 times out of 9 that had them only on disk. Four runs ran
// `cat .github/pull_request_template.md` unprompted, so agents reach for the template by
// convention even when nothing tells them to. The requirement now lives where it is read,
// and this test keeps the template and the rules from drifting apart.
// Named once: the test reads this section by its heading in three places, and a heading
// that drifts in one of them is a check that stops looking at anything.
const REHEARSAL = '## Database migration rehearsal';

const REQUIRED = [
  { heading: '## Requests per second', rule: 'AGENTS.md', asks: /requests? per second/i },
  { heading: '## Modern Web Guidance', rule: 'apps/web/AGENTS.md', asks: /Modern Web Guidance/ },
  { heading: REHEARSAL, rule: 'AGENTS.md', asks: /Before opening a code PR, run the \[local migration rehearsal\]\(\S+\) and record the local target and result/i },
];
// Anchored on the repo, not the shell's directory: run from apps/web, a check that
// resolves paths against the working directory crashes or passes on the wrong file.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const template = read('.github/pull_request_template.md');
// A heading inside an HTML comment is not a heading the writer sees, and `includes` on the
// raw text counted one. The template's own instructions live in comments, so strip them.
const visible = template.replace(/<!--[\s\S]*?-->/g, '');
// Headings the template may carry that no rule asks for: the summary of the change itself.
const UNRULED = ['## What changed', '## Checks run'];

test('the pull request template asks for every line the instructions require', () => {
  for (const { heading } of REQUIRED) {
    assert.ok(visible.includes(heading), `the template is missing "${heading}"`);
  }
});

test('the template carries no field that no rule asks for', () => {
  // Checking only the required headings let the template grow a field of its own, which
  // then reads as official to every agent that fills it in.
  const headings = [...visible.matchAll(/^##+ .*$/gm)].map(([line]) => line.trim());
  const known = [...REQUIRED.map(({ heading }) => heading), ...UNRULED];
  const extra = headings.filter((heading) => !known.includes(heading));
  assert.deepEqual(extra, [],
    'a template field with no rule behind it. Add the rule, or drop the field:\n  '
    + extra.join('\n  '));
});

test('every template field still traces to a rule that asks for it', () => {
  for (const { heading, rule, asks } of REQUIRED) {
    // The rules wrap across lines, so compare on collapsed whitespace.
    const prose = read(rule).replace(/\s+/g, ' ');
    assert.match(prose, asks,
      `${rule} no longer asks for ${heading}: drop the field from the template too`);
  }
});

test('the template asks for the rehearsal the rule asks for, word for word', () => {
  // AGENTS.md asks for the rehearsal "Before opening a code PR", not only for a schema
  // change, and for the local target and result. A template that narrows a rule is worse
  // than no template: it looks official.
  //
  // Asserted as the WHOLE section, word for word, after collapsing whitespace. Two
  // weaker versions came first. One refused a single phrase, `for a schema change`. The
  // second asked positively for "every code PR", "target" and "result" and still passed
  // on three narrowings a review wrote in a minute — "unless it touches no migration",
  // "when a migration changed, not every code PR" (the positive phrase matched inside its
  // own negation) and a flat "Skip it for UI work." appended after. A blocklist of
  // narrowing phrases cannot be finished, and a checklist of positive words can always
  // have a sentence added underneath that takes them back.
  //
  // So the section is pinned entire. Rewording the template is then a deliberate change
  // here, which is the whole point: the template must not drift from the rule quietly.
  // Read from the ORIGINAL template, not the comment-stripped copy — a template's HTML
  // comments are the instructions whoever fills it in reads, so wording that narrows the
  // rule narrows it from inside a comment too, and that is the only place it was likely
  // to be written.
  const REQUIRED = `${REHEARSAL}
<!-- Required by AGENTS.md "Database" before every code PR, whatever the change: the
local target and the result. -->`;

  assert.ok(template.includes(REHEARSAL), `the template has no ${REHEARSAL} section`);
  const from = template.indexOf(REHEARSAL);
  const next = template.indexOf('\n## ', from + 1);
  const section = template.slice(from, next === -1 ? undefined : next);
  const collapse = (text) => text.replace(/\s+/g, ' ').trim();
  assert.equal(collapse(section), collapse(REQUIRED),
    'the rehearsal section no longer matches the rule it quotes. If AGENTS.md changed,\n'
    + 'change both and say so; if it did not, this is a narrowing.');
});

test('the template stays short enough to be read', () => {
  assert.ok(template.length < 1500, 'a template nobody finishes is a template nobody reads');
});
