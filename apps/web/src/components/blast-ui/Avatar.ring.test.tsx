import assert from "node:assert/strict";
import test from "node:test";
import { renderToString } from "react-dom/server";

import { readFileSync } from "#web/test/css-design-px.ts";

import { Avatar } from "./Avatar";

// The runner applies no CSP. The ring must be sized by its content: a width and height written into the server's HTML
// are dropped by the site's policy, and the ring is a block that would then fill its parent.
const css = readFileSync(new URL("./Avatar.module.css", import.meta.url), "utf8");

test("an edition ring is as big as its avatar through CSS, with no style attribute", () => {
  const html = renderToString(<Avatar accountId="0xabc" avatarUrl={null} ring={{ edition: "gold", source: "/ring.png" }} size={44} />);
  assert.match(html, /data-card-edition="gold"/);
  assert.match(html, /width="44"/);
  assert.doesNotMatch(html, / style="/);
  assert.doesNotMatch(html, /data-csp-style/);
  assert.match(css, /\.ring \{[^}]*display: grid; width: fit-content;/);
});
