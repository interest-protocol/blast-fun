import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalogIssues } from './catalog-coverage.mjs';

const file = 'apps/web/src/components/blast-ui/kit/Badge.tsx';
const fixture = file.replace('.tsx', '.example.tsx');
const src = 'export function Badge(props: {tone: "up" | "down"}) { return <span/>; }';
const example = 'export default [{id:"badge-up", render:()=><Badge tone="up"/>}]';

test('a new shared component needs an example that renders it', () => {
  assert.match(catalogIssues(file, '', src, () => '')[0], /Missing catalog examples for Badge/);
  assert.deepEqual(catalogIssues(file, '', src, () => '<Other/>'), ['Exercise Badge in its example.']);
  assert.deepEqual(catalogIssues(file, '', src, () => example), []);
  for (const suffix of ['export default Badge', 'export { Badge }', 'export { Badge as Banner }']) {
    assert.match(catalogIssues(file, '', 'const Badge = () => <div/>; ' + suffix, () => '')[0], /Missing/);
  }
});

test('feature code, private helpers and new variants owe nothing', () => {
  assert.deepEqual(catalogIssues(file.replace('blast-ui/kit', 'feature'), '', src, () => ''), []);
  assert.deepEqual(catalogIssues(file, '', 'function Internals() {}', () => ''), []);
  assert.deepEqual(catalogIssues(file, src, src.replace('"up"', '"flat" | "up"'), () => example), []);
  assert.deepEqual(catalogIssues(file, src, src + ' ', () => ''), []);
});

test('existing example states stay while their component exists', () => {
  assert.match(catalogIssues(fixture, example, '', () => src)[0], /badge-up/);
  assert.match(catalogIssues(fixture, example, example.replace('badge-up', 'badge-x'), () => '')[0], /badge-up/);
  assert.match(catalogIssues(fixture, example, example.replace('tone="up"', ''), () => '')[0], /tone=up/);
  assert.deepEqual(catalogIssues(fixture, example, '', () => ''), []);
});

test('only IDs on exported catalog entries count as states', () => {
  const before = 'const data = {id:"payment"}; const items = [{id:"story", props:{id:"record"}}] as const; export default items;';
  const after = before.replace('payment', 'deposit').replace('record', 'account');
  assert.deepEqual(catalogIssues(fixture, before, after, () => ''), []);
  assert.match(catalogIssues(fixture, before, after.replace('story', 'other'), () => '')[0], /state story/);
});

test('a variant may move into the example\'s client sibling', () => {
  const before = 'export default [{id:"badge-up", render:()=><Frame state="open"/>}]';
  const after = 'export default [{id:"badge-up", render:()=><FrameExample/>}]';
  const client = '"use client"; export const FrameExample = () => <Frame state="open"/>;';
  assert.deepEqual(catalogIssues(fixture, before, after, path => path.endsWith('.client.tsx') ? client : src), []);
  assert.match(catalogIssues(fixture, before, after, () => src)[0], /Frame state=open/);
});
