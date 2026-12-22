import assert from "node:assert/strict";
import test from "node:test";

import { inspectUi, isSource, KEPT, webSources } from "./unreachable-ui.mjs";

const unreachableFiles = (sources, kept) => inspectUi(sources, kept).unreachable;
const app = (extra = {}) => new Map(Object.entries({
  "src/app/page.tsx": 'import { Home } from "#web/components/Home.tsx";',
  "src/components/Home.tsx": 'import styles from "./Home.module.css"; const Chart = lazy(() => import("./Chart"));',
  "src/components/Home.module.css": ".home {}",
  "src/components/Chart.tsx": 'new Worker(new URL("./chart.worker.ts", import.meta.url));',
  "src/components/chart.worker.ts": "",
  ...extra,
}));

test("every exception is still needed, and nothing else is unreachable", () => {
  const { computed, unreachable } = inspectUi(webSources(), new Set());
  assert.deepEqual(unreachable, [...KEPT].sort());
  assert.deepEqual(computed, []);
});

test("only a file Next serves is a route: not page2, not a private folder; a .jsx page is", () => {
  assert.ok(isSource("src/app/old/page.jsx"), "the inventory reads every page Next serves");
  const files = { "src/components/Old.tsx": "export function Old() {}" };
  const mounted = (page) => unreachableFiles(app({ ...files, [page]: 'import "#web/components/Old.tsx";' })).length === 0;
  assert.equal(mounted("src/app/page2.tsx"), false);
  assert.equal(mounted("src/app/_private/page.tsx"), false);
  assert.equal(mounted("src/app/old/page.jsx"), true);
  assert.equal(mounted("src/app/icon2.tsx"), true);
});

test("a script a route runs keeps what it reads", () => {
  assert.deepEqual(unreachableFiles(app({
    "src/app/tool/page.tsx": 'import "#web/scripts/tool.ts";',
    "scripts/tool.ts": 'import "#web/components/Used.tsx";',
    "src/components/Used.tsx": "export function Used() {}",
  })), []);
});

test("imports, lazy imports, stylesheets and workers count as uses", () => {
  assert.deepEqual(unreachableFiles(app()), []);
});

test("a component nothing mounts is reported, with what only it uses", () => {
  assert.deepEqual(unreachableFiles(app({
    "src/components/OldHome.tsx": 'import "./OldRow.tsx"; import "./Chart";',
    "src/components/OldRow.tsx": "",
  })), ["src/components/OldHome.tsx", "src/components/OldRow.tsx"]);
});

test("a test and its helpers, a catalog example or a dev page do not keep a component alive", () => {
  assert.deepEqual(unreachableFiles(app({
    "src/components/Old.tsx": "",
    "src/components/Old.test.tsx": 'import "./Old.tsx";',
    "src/components/Old.example.tsx": 'import "./Old.tsx";',
    "src/app/dev/ui/page.dev.tsx": 'import "../../../components/Old.tsx";',
    "test/fixtures/old.tsx": 'import "../../src/components/Old.tsx";',
    "e2e/lib/old.ts": 'import "../../src/components/Old.tsx";',
  })), ["src/components/Old.tsx"]);
});

test("importing a component's types does not keep the component, only a file of types", () => {
  assert.deepEqual(unreachableFiles(app({
    "src/components/Home.tsx": 'import "./Home.module.css"; import "./Chart"; import type { Props } from "./Old.tsx"; export type { Row } from "./row-types.ts";',
    "src/components/Old.tsx": 'import "./Old.module.css";\nexport type Props = {};\nexport function Old() {}',
    "src/components/Old.module.css": "",
    "src/components/row-types.ts": "export type Row = {};",
  })), ["src/components/Old.module.css", "src/components/Old.tsx"]);
});

test("every way to import only types is a type import, and a component exported by name still runs", () => {
  const old = { "src/components/Old.tsx": "type Props = {};\nfunction Old() {}\nexport { Old };\nexport type { Props };" };
  const home = (text) => unreachableFiles(app({ ...old, "src/components/Home.tsx": `import "./Home.module.css"; import "./Chart"; ${text}` }));
  for (const text of [
    'import { type Props } from "./Old.tsx";',
    'export { type Props } from "./Old.tsx";',
    'type P = import("./Old.tsx").Props;',
    '// import { Old } from "./Old.tsx";',
  ]) assert.deepEqual(home(text), ["src/components/Old.tsx"], text);
  assert.deepEqual(home('import { type Props, Old } from "./Old.tsx";'), []);
});

test("an import of a computed path is reported, since what it opens cannot be known", () => {
  const { computed } = inspectUi(app({ "src/components/Home.tsx": 'import "./Home.module.css"; import "./Chart";\nimport(`./panels/${name}.tsx`);' }));
  assert.deepEqual(computed, ["src/components/Home.tsx:2"]);
});
