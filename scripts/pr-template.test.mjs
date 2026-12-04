import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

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
const template = readFileSync('.github/pull_request_template.md', 'utf8');

test('the pull request template asks for every line the instructions require', () => {
  for (const { heading } of REQUIRED) {
    assert.ok(template.includes(heading), `the template is missing "${heading}"`);
  }
});

test('every template field still traces to a rule that asks for it', () => {
  for (const { heading, rule, asks } of REQUIRED) {
    // The rules wrap across lines, so compare on collapsed whitespace.
    const prose = readFileSync(rule, 'utf8').replace(/\s+/g, ' ');
    assert.match(prose, asks,
      `${rule} no longer asks for ${heading}: drop the field from the template too`);
  }
});

test('the template stays short enough to be read', () => {
  assert.ok(template.length < 1500, 'a template nobody finishes is a template nobody reads');
});
