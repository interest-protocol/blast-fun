import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { SocialShell } from "./SocialShell";
import { SocialViewerProvider } from "./SignInGate";
import { SocialAccountContext } from "./use-social-account";

const router = { bfcacheId: "test", push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const viewer = { accountId: "pilot", callsign: "pilot", displayName: "Pilot", avatarUrl: null, verified: false };

test("the real social shell server-renders a verified account while its client session remains pending", () => {
  const client = createTestQueryClient();
  try {
    const html = renderToStaticMarkup(withQueryClient(client,
      <AppRouterContext value={router}><PathnameContext value="/presale/test">
        <SocialAccountContext value={{ status: "loading", account: null, refresh() {} }}>
          <SocialViewerProvider signedIn={false} sessionPending callsign={null}>
            <SocialShell initialSession={{ signedIn: true, viewer, viewerLoading: false, viewerError: false }}><p>Presale</p></SocialShell>
          </SocialViewerProvider>
        </SocialAccountContext>
      </PathnameContext></AppRouterContext>,
    ));
    // Desktop paints the seeded session. Mobile holds the portfolio slot until verification.
    const bars = [...html.matchAll(/<header[\s\S]*?<\/header>/g)].map((each) => each[0]);
    assert.equal(bars.length, 2, "the desktop header and the phone bar");
    const [desktop, phone] = bars;

    // The verified account can paint while both wallet controls wait for the same read.
    assert.match(desktop, /aria-label="Loading wallet"/);
    assert.match(desktop, /data-header-profile=""/);
    assert.doesNotMatch(desktop, /<button[^>]*data-header-profile|aria-haspopup="menu"/);
    assert.match(desktop, /data-header-account="signed-in"/);
    for (const slot of ["balance", "wallet"]) {
      assert.ok(desktop.includes('data-header-' + slot + '="loading"'));
    }
    assert.doesNotMatch(desktop, /data-header-preset|<button[^>]*data-header-(?:balance|wallet)/);

    assert.match(phone, /data-shell-topbar/);
    assert.doesNotMatch(phone, /data-header-wallet/);
    assert.match(phone, /Loading portfolio/);
    assert.doesNotMatch(phone, /Account menu|Notifications|Portfolio value/);
    assert.equal(html.match(/data-shell-tabbar=/g)?.length, 1);

    for (const bar of bars) assert.doesNotMatch(bar, /Sign in|accountPlaceholder|Unavailable|\$0\.00/);
  } finally {
    client.clear();
  }
});

for (const path of ["/", "/launch", "/@kai", "/settings", "/coin/test"]) {
  test(`one mobile shell while ${path} hydrates`, () => {
    const client = createTestQueryClient();
    try {
      const html = renderToStaticMarkup(withQueryClient(client,
        <AppRouterContext value={router}><PathnameContext value={path}>
          <SocialAccountContext value={{ status: "loading", account: null, refresh() {} }}>
            <SocialViewerProvider signedIn={false} sessionPending callsign={null}>
              <SocialShell><p>Page</p></SocialShell>
            </SocialViewerProvider>
          </SocialAccountContext>
        </PathnameContext></AppRouterContext>,
      ));
      const doc = new JSDOM(html).window.document;
      assert.equal(doc.querySelectorAll("[data-shell-topbar]").length, 1);
      const phone = doc.querySelector("[data-shell-topbar]")!;
      assert.ok(phone.querySelector('[aria-label="Blast home"]'));
      // The 24h strip holds its own row under the bar from the first paint; a coin page has none.
      assert.equal(phone.querySelector("[data-home-live-trade]"), null);
      assert.equal(!!phone.nextElementSibling?.matches("[data-shell-strip]:has([data-home-live-trade])"), !path.startsWith("/coin/"));
      assert.equal(phone.querySelectorAll('[data-header-account="loading"] > *').length, 1);
      assert.equal(phone.querySelector("[data-header-wallet]"), null);
      assert.equal(phone.querySelector('[aria-label="Account menu"], [aria-label^="Notifications"], [data-header-sign-in]'), null);
      assert.equal(doc.querySelectorAll("[data-shell-tabbar]").length, 1);
      const tabs = doc.querySelector("[data-shell-tabbar]")!;
      assert.deepEqual([...tabs.querySelectorAll("a,button")].map(node => node.getAttribute("aria-label")),
        ["Home", "Swap", "Launch a coin", "Search", "Loading profile"]);
      assert.equal(tabs.querySelector('[aria-current="page"]')?.getAttribute("href") ?? null,
        path === "/" || path === "/launch" ? path : null);
    } finally {
      client.clear();
    }
  });
}
