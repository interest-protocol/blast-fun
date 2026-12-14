import assert from "node:assert/strict";
import test from "node:test";
import { socialWalletSchema } from "@blast/core/modules/social/contracts/coins.ts";
import { QueryClient } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

import { WalletTradesProvider } from "#web/components/launchpad/activity/wallet-trades.tsx";
import { SocialViewerProvider } from "#web/components/social/SignInGate.tsx";
import { walletIdentityQuery, walletIdentityScope } from "#web/components/social/queries.ts";
import { QueryProvider } from "#web/lib/query/provider.tsx";
import { COIN_FIXTURE } from "../../../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts";

import { ThesesHarness } from "./ThesesHarness.tsx";
import { THESES_FIXTURE_WALLETS } from "./theses-fixtures.ts";

test("the harness exposes both signer fixtures and requires a session before composing", () => {
  for (const launchId of [
    COIN_FIXTURE.launchId,
    `0x${"b1".padStart(64, "0")}`,
  ]) {
    const html = renderToStaticMarkup(<ThesesHarness launchId={launchId} />);
    assert.match(html, new RegExp(`Launch <code>${launchId}</code>`));
    assert.match(html, /Privy embedded wallet/);
    assert.match(html, /Fixture wallet/);
    assert.match(html, /Sign in to post a thesis/);
    assert.doesNotMatch(html, /Post thesis|Post update|Post with (Privy|wallet)|Publish thesis/);
    assert.ok(
      html.includes(THESES_FIXTURE_WALLETS.creator) &&
        html.includes(THESES_FIXTURE_WALLETS.other),
    );
  }
});

test("the signed-in composer follows the active signer and launch wallet", () => {
  for (const signer of ["wallet", "privy"] as const) {
    const client = new QueryClient();
    const viewer = { sessionIdentity: signer, callsign: null };
    const { queryKey } = walletIdentityQuery(walletIdentityScope(viewer), async () => null);
    const address = signer === "wallet" ? THESES_FIXTURE_WALLETS.creator : `0x${"42".repeat(32)}`;
    client.setQueryData(queryKey, socialWalletSchema.parse({
      address, signer, fee: signer === "wallet" ? "wallet" : "sponsored", coins: null, as_of_ms: 0,
    }));
    const html = renderToStaticMarkup(
      <QueryProvider client={client}>
        <SocialViewerProvider signedIn {...viewer}>
          <WalletTradesProvider deployer={THESES_FIXTURE_WALLETS.creator}>
            <ThesesHarness launchId={COIN_FIXTURE.launchId} />
          </WalletTradesProvider>
        </SocialViewerProvider>
      </QueryProvider>,
    );
    assert.match(html, /Post thesis/);
    assert.doesNotMatch(html, /Sign in to post|Post with/);
    assert.equal(html.includes("Requires a free wallet signature"), signer === "wallet");
    assert.equal(html.includes("Creator update"), signer === "wallet");
    client.clear();
  }
});
