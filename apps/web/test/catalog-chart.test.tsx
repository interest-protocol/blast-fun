import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { CoinControls, LaunchSpike, OpeningHistory, QuietHistory } from "../src/app/dev/ui/screens/Chart.dev.tsx";

test("chart examples render a price skeleton on the server before the browser draws candles", () => {
  for (const Example of [OpeningHistory, QuietHistory, LaunchSpike, CoinControls]) {
    const html = renderToStaticMarkup(<Example />);
    assert.match(html, /aria-label="Loading price history"/, Example.name);
    assert.doesNotMatch(html, /data-kline-plot/, Example.name);
  }
});
