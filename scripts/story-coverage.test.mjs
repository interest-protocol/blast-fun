import { test } from 'node:test';
import assert from 'node:assert/strict';
import { storyIssues } from './story-coverage.mjs';

const file = 'apps/web/src/components/blast-ui/kit/Badge.tsx';
const src = 'export function Badge(props: {tone: "up" | "down"}) { return <span/>; }';
const story = 'export default [{id:"badge-up", render:()=><Badge tone="up"/>}]';
test('new component, missing variant and unrelated fixture fail', () => {
  assert.match(storyIssues(file, '', src, () => '')[0], /Missing/);
  assert.deepEqual(storyIssues(file, '', src, () => story), ['Add an example for the new variant Badge tone=down.']);
  assert.match(storyIssues(file, '', src, () => '<Other/>')[0], /Badge/);
  assert.deepEqual(storyIssues(file, '', src, () => story.replace('}]', '},{id:"badge-down",render:()=> <Badge tone="down"/>}]')), []);
});
test('existing controls do not license a new untested state', () => {
  assert.deepEqual(storyIssues(file, src, src.replace('"up"', '"flat" | "up"'), () => story), ['Add an example for the new variant Badge tone=flat.']);
  assert.match(storyIssues(file.replace('.tsx','.example.tsx'), story, '', () => src)[0], /badge-up/);
});
test('a removed component takes its examples with it', () => {
  assert.deepEqual(storyIssues(file.replace('.tsx','.example.tsx'), story, '', () => ''), []);
  assert.match(storyIssues(file.replace('.tsx','.example.tsx'), story, story.replace('badge-up', 'badge-x'), () => '')[0], /badge-up/);
});
test('new presentation belongs to the shared catalog, helpers stay with their owner', () => {
  assert.match(storyIssues(file.replace('blast-ui/kit','feature'), '', src, () => '')[0], /blast-ui/);
  assert.deepEqual(storyIssues(file,'','function Internals() {}', () => ''), []);
});
test('an import or matching label alone is insufficient', () => {
  const dummy = 'import { Badge } from "./Badge"; export default [{id:"badge-up",render:()=> <Other label="down"/>}]';
  assert.equal(storyIssues(file, '', src, () => dummy).length, 3);
});
test('a same-file alias and a changed example with a retained ID are checked', () => {
  const alias = 'type Tone = "up" | "down"; ' + src.replace('"up" | "down"', 'Tone');
  assert.match(storyIssues(file, '', alias, () => story)[0], /tone=down/);
  const fixture = file.replace('.tsx', '.example.tsx');
  assert.match(storyIssues(fixture, story, story.replace('tone="up"', ''), () => '')[0], /tone=up/);
});
test('a later export or a variant on a different tag cannot bypass coverage', () => {
  for (const suffix of ['export default Badge', 'export { Badge }', 'export { Badge as Banner }']) {
    assert.match(storyIssues(file, '', 'const Badge = () => <div/>; ' + suffix, () => '')[0], /Missing/);
  }
  assert.match(storyIssues(file, '', src, () => story + '; <Other tone="down"/>')[0], /tone=down/);
  assert.deepEqual(storyIssues(file, src, src, () => ''), []);
});
test('a sibling component cannot cover the same variant on a different export', () => {
  const before = 'type A = { tone: "pink" }; export function One(p: A) {} export const Two = (p: {tone: "black"}) => <div/>;';
  const after = before.replace('"pink"', '"pink" | "black"');
  const example = 'export default [{id:"two", render:() => <Two tone="black"/>}]';
  assert.deepEqual(storyIssues(file, before, after, () => example), ['Add an example for the new variant One tone=black.']);
  assert.deepEqual(storyIssues(file, before, after, () => example.replace('Two', 'One')), []);
});
test('only IDs on exported catalog entries count as states', () => {
  const fixture = file.replace('.tsx', '.example.tsx');
  const before = 'const data = {id:"payment"}; const items = [{id:"story", props:{id:"record"}}] as const; export default items;';
  const after = before.replace('payment','deposit').replace('record','account');
  assert.deepEqual(storyIssues(fixture, before, after, () => ''), []);
  assert.match(storyIssues(fixture, before, after.replace('story','other'), () => '')[0], /state story/);
});
