import assert from "node:assert/strict";
import test from "node:test";

import { KEPT, unreachableFiles, webSources } from "./unreachable-ui.mjs";

const app = (extra = {}) => new Map(Object.entries({
  "src/app/page.tsx": 'import { Home } from "#web/components/Home.tsx";',
  "src/components/Home.tsx": 'import styles from "./Home.module.css"; const Chart = lazy(() => import("./Chart"));',
  "src/components/Home.module.css": ".home {}",
  "src/components/Chart.tsx": 'new Worker(new URL("./chart.worker.ts", import.meta.url));',
  "src/components/chart.worker.ts": "",
  ...extra,
}));

test("a kept file still exists and still needs its exception", () => {
  const sources = webSources();
  for (const file of KEPT) assert.ok(sources.has(file), `${file} is gone: drop it from KEPT`);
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

test("a test, a catalog example or a dev page does not keep a component alive", () => {
  assert.deepEqual(unreachableFiles(app({
    "src/components/Old.tsx": "",
    "src/components/Old.test.tsx": 'import "./Old.tsx";',
    "src/components/Old.example.tsx": 'import "./Old.tsx";',
    "src/app/dev/ui/page.dev.tsx": 'import "../../../components/Old.tsx";',
    "test/fixtures/old.tsx": 'import "../../src/components/Old.tsx";',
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
