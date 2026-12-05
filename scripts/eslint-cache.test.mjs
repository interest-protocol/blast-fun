import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { PLUGIN_SOURCES } from './eslint/non-web.mjs';

const ESLINT_DIR = join(dirname(fileURLToPath(import.meta.url)), 'eslint');

// `npm run lint` passes `--cache`, and eslint keys a cache entry on each plugin's meta
// name and version. Our plugins are inline, so their version is a hash of their own
// sources — and a file left out of that hash is a file whose edits the cache cannot see.
//
// This is not hypothetical. `blast-text` shipped reusing `blastUiVersion`, which hashes
// only the four shared-controls and shared-patterns files, so removing an entry from
// `ui-language-legacy.json` left every cached pass valid: the warm run reported nothing
// while the uncached run reported the violation. A check whose own edits are invisible to
// it cannot fail. CI survives it only because `npm ci` wipes `node_modules`, where the
// cache lives; every local run, and every worktree sharing a symlinked `node_modules`,
// does not.
test('every file a rule reads is in its own plugin’s cache version hash', () => {
  const missing = [];
  for (const [plugin, files] of Object.entries(PLUGIN_SOURCES)) {
    const listed = new Set(files);
    for (const module of files.filter((file) => file.endsWith('.mjs'))) {
      const source = readFileSync(join(ESLINT_DIR, module), 'utf8');
      // Anything this rule names that is a real file beside it: a ledger it reads, a
      // helper it imports. Both `"./x.json"` and `join(HERE, "x.json")` are caught.
      for (const [, named] of source.matchAll(/['"`](?:\.\/)?([\w.-]+\.(?:json|mjs))['"`]/g)) {
        if (!existsSync(join(ESLINT_DIR, named)) || listed.has(named)) continue;
        missing.push(`${plugin}: ${module} reads ${named}, which is not in PLUGIN_SOURCES`);
      }
    }
  }
  assert.deepEqual(missing, [],
    'add these to the plugin’s own list in non-web.mjs. Until then, eslint --cache keeps\n'
    + 'every cached pass after an edit to them, so the rule silently stops re-running:\n  '
    + missing.join('\n  '));
});

test('each plugin hashes its own sources, so one family cannot invalidate another', () => {
  const names = Object.keys(PLUGIN_SOURCES);
  assert.ok(names.length >= 2, 'this test is pointless with one plugin');
  for (const plugin of names) {
    assert.ok(PLUGIN_SOURCES[plugin].length > 0, `${plugin} hashes nothing`);
    for (const file of PLUGIN_SOURCES[plugin]) {
      assert.ok(existsSync(join(ESLINT_DIR, file)), `${plugin} lists ${file}, which is gone`);
    }
  }
  // No file in two lists: a shared file would make either family's edit invalidate both,
  // which is the coupling that caused the bug in the first place.
  const all = Object.values(PLUGIN_SOURCES).flat();
  assert.equal(new Set(all).size, all.length, 'a source file is listed under two plugins');

  // The registration must use its own plugin's version, which is the mistake that shipped.
  const config = readFileSync(join(ESLINT_DIR, 'non-web.mjs'), 'utf8');
  for (const plugin of names) {
    const camel = plugin.replace(/-(\w)/g, (_, letter) => letter.toUpperCase());
    assert.match(config, new RegExp(`name: "${plugin}", version: ${camel}Version`),
      `${plugin} must be registered with ${camel}Version, not another plugin's`);
  }
});
