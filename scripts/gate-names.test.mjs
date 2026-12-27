import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

/** The branch rules wait for these names. Under another one a pull request never becomes ready, and no check says why. */
const GATES = { 'contributor.yml': 'Contributor gate', 'backend-architecture.yml': 'Backend architecture gate' };

test('each gate keeps the name that the branch rules ask for', () => {
  for (const [file, name] of Object.entries(GATES)) {
    const workflow = readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), 'utf8');
    assert.match(workflow, new RegExp(`^    name: .*${name}\\b`, 'm'), file);
  }
});
