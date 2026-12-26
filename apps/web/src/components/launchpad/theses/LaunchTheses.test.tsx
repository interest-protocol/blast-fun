import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import type { PublicPost } from "@blast/core/modules/launchpad-social/post-contract.ts";
import { FIXTURE_ALPHA_THESES } from "../../../../../../packages/server/test/fixtures/modules/launchpad-social/fixtures.ts";
import { LaunchPosts } from "./LaunchTheses.tsx";

const [UPDATE, DUPLICATE, REVISED] = FIXTURE_ALPHA_THESES.theses;
const NOW = Date.parse("2026-10-02T12:45:00.000Z");
const render = (...posts: readonly PublicPost[]) => renderToStaticMarkup(<LaunchPosts posts={posts} nowMs={NOW} />);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

test("an older thesis is a row of the coin's own list: its writer, stance, words, evidence and what Blast found in the wallet", () => {
  const html = render(UPDATE, DUPLICATE, REVISED);
  const words = text(html);
  assert.equal(html.match(/<article/g)?.length, 3);
  assert.match(words, /Creator update Wallet when checked: Holder/);
  assert.match(words, /Liquidity plan published; migration target unchanged\. example\.com\/alpha-plan/);
  assert.match(words, /Wallet when checked: No position/);
  assert.match(words, /Anonymous .*Neutral Position: Position private/, "no wallet known: plain words, nothing to tap");
  assert.match(words, /Revised 1 Oct ’26/);
  assert.doesNotMatch(words, /[Cc]heckpoint|00000000…00/, "no internal ID or implementation detail");
});

test("the writer opens their profile, or their wallet copies in one tap", () => {
  const wallet = `0x${"ab".repeat(32)}`;
  const html = render(
    { ...DUPLICATE, author: { type: "account", callsign: "quasar", displayName: "Quasar", avatarUrl: null, verified: true } },
    { ...REVISED, author: { type: "address", address: wallet } },
  );
  assert.equal(html.match(/href="\/@quasar"/g)?.length, 2, "the name and the picture open the profile");
  assert.match(html, /<button aria-label="0xabab…abab\. Copy wallet address"/);
});

test("text and links stay inert: markup is shown as text and only https links are links", () => {
  const html = render({
    ...DUPLICATE,
    body: "<script>alert(1)</script> [click](javascript:alert(1)) <img src=x onerror=alert(1)>",
    evidenceLinks: ["https://example.com/ok", "javascript:alert(1)"],
  });
  assert.doesNotMatch(html, /<script|<img|href="javascript/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.equal(html.match(/<a /g)?.length, 1, "only the https link is a link");
});
