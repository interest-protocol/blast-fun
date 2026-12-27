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

test('a story may stop borrowing a variant its own component still shows, never the last example of it', () => {
  const story = fixture.replace('Badge', 'Card');
  const own = 'import { Badge } from "./Badge.tsx"; ' + example;
  const before = 'import { Badge } from "./Badge.tsx"; export default [{id:"card", render:()=><Card><Badge tone="up"/></Card>}]';
  const after = 'export default [{id:"card", render:()=><Card/>}]';
  const issues = (from, examples) => catalogIssues(story, from, after, path => path === fixture ? examples : src);
  assert.deepEqual(issues(before, own), []);
  assert.deepEqual(issues(before.replace('./Badge.tsx', '#web/components/blast-ui/kit/Badge.tsx'), own), []);
  assert.match(issues(before, '')[0], /Badge tone=up/);
  // A renamed import is still the same component, and a namesake is not.
  const renamed = before.replace('{ Badge }', '{ Badge as Pill }').replace('<Badge', '<Pill');
  assert.deepEqual(issues(renamed, own), []);
  assert.match(issues(renamed, own.replace('./Badge.tsx', './Other.tsx').replaceAll('Badge }', 'Pill }').replace('<Badge', '<Pill'))[0], /Pill tone=up/);
  // The component's own examples cannot vouch for a variant they just dropped.
  assert.match(catalogIssues(fixture, own, own.replace('tone="up"', ''), path => path === fixture ? own.replace('tone="up"', '') : '')[0], /Badge tone=up/);
});

test('a variant leaves the catalog once its component stops offering it, and not before', () => {
  const imported = 'import { Badge } from "./Badge.tsx"; ' + example;
  const issues = component => catalogIssues(fixture, imported, imported.replace('tone="up"', ''), path => path === file ? component : '');
  assert.deepEqual(issues(src.replace('"up" | ', '')), []);
  assert.match(issues(src)[0], /Badge tone=up/);
  // Named, shared and narrowed props are read through; another type's field of the same name is not this one's.
  assert.deepEqual(issues('type Tone = "down" | "flat"; type Look = Readonly<{ tone?: Tone }>; export function Badge({ tone }: Look & { id: string }) { return <span/>; }'), []);
  assert.match(issues('type Row = { tone: "quiet" }; ' + src)[0], /Badge tone=up/);
  assert.match(issues('type Row = { tone: "quiet" }; export function Badge(props: BadgeProps) { return <span/>; }')[0], /Badge tone=up/);
  assert.deepEqual(issues('export function Badge() { return <span/>; }'), []);
  // A native element or a Base UI part takes no tone of ours; another component's props might.
  assert.deepEqual(issues('export function Badge(props: Omit<ComponentPropsWithRef<"span">, "style">) { return <span/>; }'), []);
  assert.deepEqual(issues('import { Switch as Base } from "@base-ui/react/switch"; type Props = Omit<Base.Root.Props, "style"> & { ref?: string }; export function Badge(props: Props) { return <span/>; }'), []);
  assert.match(issues('export function Badge(props: ComponentProps<typeof Tag>) { return <span/>; }')[0], /Badge tone=up/);
  // A generic type is read through, and a field or a whole part that hangs on its parameter stays unknown.
  assert.deepEqual(issues('type Props<V extends string> = { fit?: boolean } & Readonly<{ value: V }>; export function Badge<V extends string>(props: Props<V>) { return <span/>; }'), []);
  assert.match(issues('type Props<V extends string> = { tone: V }; export function Badge(props: Props<"up">) { return <span/>; }')[0], /Badge tone=up/);
  assert.match(issues('type Props<P> = P & { id: string }; export function Badge(props: Props<{ tone: "up" }>) { return <span/>; }')[0], /Badge tone=up/);
  // Fields picked by name from a type kept elsewhere are only those.
  const picked = keys => 'import type { Look } from "./look.ts"; export function Badge(props: Pick<Look, ' + keys + '> & { id: string }) { return <span/>; }';
  assert.deepEqual(issues(picked('"steps" | "wide"')), []);
  assert.match(issues(picked('"steps" | "tone"'))[0], /Badge tone=up/);
  assert.match(issues(picked('Fields'))[0], /Badge tone=up/);
  // A value list kept in another file proves nothing either way.
  assert.match(issues('import type { Tone } from "./tones.ts"; export function Badge(props: { tone: Tone }) { return <span/>; }')[0], /Badge tone=up/);
});

test('a state leaves with the component or the prop it drew, and not before', () => {
  const imported = 'import { Badge } from "./Badge.tsx"; ' + example;
  const issues = component => catalogIssues(fixture, imported, 'export default [{id:"badge-other", render:()=><Badge/>}]', path => path === file ? component : '');
  assert.deepEqual(issues('export function Tag() { return <span/>; }'), []);
  assert.deepEqual(issues('export function Badge(props: { count: number }) { return <span/>; }'), []);
  assert.match(issues(src)[0], /state badge-up/);
  assert.match(issues('export function Badge(props: BadgeProps) { return <span/>; }')[0], /state badge-up/);
});

test('a state drawn with a bare switch leaves once the component drops that switch, and not before', () => {
  const row = 'export function Badge(props: Omit<ComponentPropsWithRef<"summary">, "style"> & { inline?: boolean; card?: boolean }) { return <span/>; }';
  const drawn = 'import { Badge } from "./Badge.tsx"; export default [{id:"badge-card", render:()=><Badge card/>}, {id:"badge-open", render:()=><Badge open/>}]';
  const left = drawn.replace('{id:"badge-card", render:()=><Badge card/>}, ', '');
  assert.match(catalogIssues(fixture, drawn, left, () => row)[0], /badge-card/);
  assert.deepEqual(catalogIssues(fixture, drawn, left, () => row.replace('; card?: boolean', '')), []);
  // A switch the native element may take proves nothing about the component.
  assert.match(catalogIssues(fixture, drawn, drawn.replace(', {id:"badge-open", render:()=><Badge open/>}', ''), () => row)[0], /badge-open/);
});
