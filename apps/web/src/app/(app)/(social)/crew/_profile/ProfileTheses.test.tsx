import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { socialProfileItemsPath } from "@blast/core/web/contracts/profiles.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { feedFirstPage } from "#web/components/social/feed-client.ts";
import { feedItem, feedPage, FIXTURE_NOW } from "../../../../../../test/fixtures/social/feed-fixtures.ts";
import { ProfileTheses } from "./ProfileTheses.tsx";

function render(own: boolean, items: ReturnType<typeof feedItem>[]) {
  const callsign = "mirachen";
  const client = createTestQueryClient();
  client.setQueryData(queryKeys.feed.list(socialProfileItemsPath(callsign)), feedFirstPage(feedPage({ items, next_cursor: null })));
  return renderToStaticMarkup(withQueryClient(client, <PathnameContext value="/@mirachen">
    <ProfileTheses callsign={callsign} nowMs={FIXTURE_NOW} own={own} />
  </PathnameContext>));
}

for (const own of [true, false]) {
  test("Profile Theses shows an unframed next step when empty, own=" + own, () => {
    const html = render(own, []);
    assert.match(html, /No theses yet/);
    assert.match(html, /href="\/"[^>]*>.*Explore coins/);
    assert.doesNotMatch(html, /empty card|<h2|<ol|caught up|Try again/);
  });
}

test("Profile Theses dates each post, keeps its actions and names the coin for the profile author only", () => {
  const yesterday = new Date(FIXTURE_NOW);
  yesterday.setDate(yesterday.getDate() - 1);
  const actor = feedItem().actor;
  assert.ok(actor?.type === "account");
  const html = render(true, [
    feedItem({ occurred_at_ms: FIXTURE_NOW }),
    feedItem({ entry_id: "a:4999", occurred_at_ms: FIXTURE_NOW }),
    feedItem({ entry_id: "a:4998", occurred_at_ms: yesterday.getTime() }),
    feedItem({ entry_id: "a:4997", occurred_at_ms: FIXTURE_NOW - 3 * 86400000,
      actor: { ...actor, callsign: "kai", display_name: "Kai", path: "/@kai" } }),
  ]);
  assert.doesNotMatch(html, />Today<|>Yesterday<|>Earlier</, "no day headings: each post says when, as every row in Profile does");
  assert.equal(html.match(/<time /g)?.length, 4);
  assert.match(html, /Meridian · \$MRDN/);
  assert.match(html, /Been using their app/);
  assert.match(html, /Rocket, 41/);
  assert.match(html, /href="\/@kai"/);
  assert.doesNotMatch(html, /href="\/@mirachen"|caught up/);
});
