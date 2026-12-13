import assert from "node:assert/strict";
import test from "node:test";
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
    /*
     * Two bars are rendered and CSS picks one by width: the desktop header the shell draws on every
     * page, then the phone's. Both must read the seeded session, since a skeleton in the first frame
     * for someone we already know is signed in is the fault this test was written for -- and it
     * would now show on a desktop, where the second bar is the hidden one.
     */
    const bars = [...html.matchAll(/<header[\s\S]*?<\/header>/g)].map((each) => each[0]);
    assert.equal(bars.length, 2, "the desktop header and the phone bar");
    const [desktop, phone] = bars;

    // The verified account can paint while all three wallet controls wait for the same read.
    assert.match(desktop, /aria-label="Account"/);
    assert.match(desktop, /data-header-account="signed-in"/);
    for (const slot of ["balance", "preset", "wallet"]) {
      assert.ok(desktop.includes('data-header-' + slot + '="loading"'));
    }
    assert.doesNotMatch(desktop, /<button[^>]*data-header-(?:balance|preset|wallet)/);

    // Phone: the balance pill, still pending its figure.
    assert.match(phone, /Account menu/);
    assert.match(phone, /Portfolio value, Loading…/);

    for (const bar of bars) assert.doesNotMatch(bar, /Sign in|accountPlaceholder|Unavailable|\$0\.00/);
  } finally {
    client.clear();
  }
});
