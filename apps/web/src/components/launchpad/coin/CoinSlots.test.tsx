import { CoinFollow } from "#web/components/blast-ui/blocks/coin/CoinMetadataRow.tsx";
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

test("coin follow announces the visible action for accounts and presales", () => {
  for (const callsign of [undefined, "nova"]) {
    for (const following of [false, true]) {
      const html = renderToStaticMarkup(<CoinFollow following={following} callsign={callsign} onToggle={() => {}} />);
      const action = following ? "Unfollow" : "Follow";
      assert.ok(html.includes(`aria-label="${action}${callsign ? " @nova" : ""}"`));
      assert.ok(html.includes(`aria-pressed="${following}"`));
      assert.ok(html.includes(`>${action}<`));
    }
  }
});
