import assert from "node:assert/strict";
import test from "node:test";
import { renderToString } from "react-dom/server";

import { RollingFigure, RollingTotal } from "./RollingFigure.tsx";

test("the server writes a figure as plain text, once", () => {
  for (const html of [
    renderToString(<RollingFigure amount={84_200} cause="7" text="$84.2K" />),
    renderToString(<RollingTotal text="$1,204" />),
    renderToString(<RollingTotal text="••••" />),
  ]) {
    assert.match(html, /^<span[^>]*>(\$84\.2K|\$1,204|••••)<\/span>$/);
  }
});
