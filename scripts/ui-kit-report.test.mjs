import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { kitReport } from './ui-kit-report.mjs';
import { themeFiles } from './ui-kit-rules.mjs';

const themes = themeFiles.map(file => [file.slice('apps/web/'.length), readFileSync(file, 'utf8')]);
const report = files => kitReport(new Map([...themes, ...Object.entries(files)]));
const page = (...names) => names.map(name => `import "#web/components/${name}";`).join('') + 'export default function Page() { return null; }';

test('one part counts once, however many pieces it is made of', () => {
  const { gaps, total } = report({
    'src/app/a/page.tsx': page('Panel.tsx'),
    'src/components/Panel.tsx': 'import { Popover } from "@base-ui/react/popover"; export const P = () => <Popover.Root><Popover.Trigger/><Popover.Popup/></Popover.Root>;',
  });
  assert.equal(total, 1);
  assert.deepEqual([...gaps.keys()], ['src/components/Panel.tsx']);
});

test('a place counts on the pages that draw it, and once for a frame most pages share', () => {
  const button = 'export const B = () => <button/>;';
  const { pages, shared, total } = report({
    'src/app/(app)/a/page.tsx': page('One.tsx', 'Frame.tsx'),
    'src/app/(app)/b/page.tsx': page('Frame.tsx'),
    'src/app/(app)/c/page.tsx': page('Frame.tsx'),
    'src/app/(app)/shared-page/feed/[layout]/page.tsx': page('Frame.tsx'),
    'src/components/One.tsx': button,
    'src/components/Frame.tsx': button,
    'src/components/One.example.tsx': button,
  });
  assert.deepEqual([...pages], [['/a', 1], ['/b', 0], ['/c', 0], ['/feed', 0]]);
  assert.equal(shared, 1);
  assert.equal(total, 2);
});

test('a page that takes its parts from the kit has nothing to warn about', () => {
  assert.equal(report({ 'src/app/a/page.tsx': 'import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx"; export default () => <KitButton>Buy</KitButton>;' }).total, 0);
});
