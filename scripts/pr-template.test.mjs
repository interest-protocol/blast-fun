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
const REQUIRED = [
  { heading: '## Requests per second', rule: 'AGENTS.md', asks: /requests? per second/i },
  { heading: '## Modern Web Guidance', rule: 'apps/web/AGENTS.md', asks: /Modern Web Guidance/ },
  { heading: '## Database migration rehearsal', rule: 'AGENTS.md', asks: /migration rehearsal/i },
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

test('the template does not narrow the rule it quotes', () => {
  // AGENTS.md asks for the rehearsal "Before opening a code PR", not only for a schema
  // change. A template that narrows a rule is worse than no template: it looks official.
  // Read from the ORIGINAL template, not the comment-stripped copy. A template's HTML
  // comments are the instructions whoever fills it in reads, so wording that narrows the
  // rule narrows it just as much from inside a comment — and stripping them first meant
  // this assertion could not see the only place the narrowing was likely to be written.
  const rehearsal = template.slice(template.indexOf('## Database migration rehearsal'));
  assert.doesNotMatch(rehearsal, /for a schema change/i,
    'the template limits the rehearsal to schema changes; AGENTS.md asks for it every time');
});

test('the template stays short enough to be read', () => {
  assert.ok(template.length < 1500, 'a template nobody finishes is a template nobody reads');
});
