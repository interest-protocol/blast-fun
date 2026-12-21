import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { socialProfileItemsPath } from "@blast/core/web/contracts/profiles.ts";
import { presale } from "#web/components/blast-ui/blocks/profile/example-presale.ts";
import { feedFirstPage } from "#web/components/social/feed-client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { feedPage, FIXTURE_NOW } from "../../../../../../test/fixtures/social/feed-fixtures.ts";
import { WalletCalls, WalletLaunches } from "./WalletPublicActivity.tsx";

const address = "0x" + "1".repeat(64);
const launch = { coin_type: "0xa::test::KITE", symbol: "KITE", role: "launcher", at_ms: String(FIXTURE_NOW) };

function renderLaunches(launches: typeof launch[]) {
  const client = createTestQueryClient();
  client.setQueryData(queryKeys.wallets.read(address, "launches"), { address, launches, more: false });
  return renderToStaticMarkup(withQueryClient(client, <PathnameContext value="/@kai">
    <WalletLaunches address={address} />
  </PathnameContext>));
}

test("Launches shows one empty state and no unused section headings", () => {
  const empty = renderLaunches([]);
  assert.equal(empty.match(/data-empty-state/g)?.length, 1);
  assert.match(empty, /No launches yet.*Explore coins/);
  assert.doesNotMatch(empty, /Bonding curve|Presales/);
  const html = renderLaunches([launch]);
  assert.match(html, /Bonding curve.*Launched · UTC.*KITE.*<time/);
  assert.ok(html.includes('href="' + coinPagePath(launch.coin_type) + '"'));
  assert.doesNotMatch(html, /No launches|Presales|data-empty-state/);
});

test("A presale call stays visible without a second empty state for theses", () => {
  const client = createTestQueryClient();
  client.setQueryData(queryKeys.feed.list(socialProfileItemsPath("kai")), feedFirstPage(feedPage({ items: [], next_cursor: null })));
  client.setQueryData(queryKeys.profiles.read("kai", "calls"), { calls: [{
    presale, committed_usd: "12.00", committed_atoms: "12000000", entry_price_usd: null, price_usd: null,
    multiple: null, value_usd: null, pnl_usd: null, last_commit_ms: FIXTURE_NOW, why: "Watching this launch", series: null,
  }] });
  const html = renderToStaticMarkup(withQueryClient(client, <PathnameContext value="/@kai">
    <WalletCalls callsign="kai" nowMs={FIXTURE_NOW} />
  </PathnameContext>));
  assert.match(html, /Presale calls · UTC.*Kite.*KITE.*Watching this launch/);
  assert.doesNotMatch(html, /data-empty-state|No theses|No calls/);
});
