import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const examples = Array.from(read('src/components/blast-ui/CATALOG.md').matchAll(/^\| `([a-z0-9-]+)` \|/gm), match => match[1]);
const stories = Object.values(JSON.parse(read('storybook-static/index.json')).entries);
const built = stories.filter(s => s.type === 'story' && s.importPath.includes('/generated/')).map(s => s.exportName.replace(/^Story_/, '').replaceAll('_', '-'));
assert.ok(examples.length > 0, 'No component fixtures found');
assert.deepEqual(built.sort(), examples.sort(), 'Storybook must include every catalog state exactly once');
console.log('Storybook indexed every catalog example (' + built.length + ').');
