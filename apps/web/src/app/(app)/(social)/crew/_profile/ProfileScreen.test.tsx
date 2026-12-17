import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../../../test/fixtures/social/test-dom.ts";
import { cardIdentityKey } from "@blast/core/modules/social/contracts/card-identity.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { PRESET_DEFAULT_PREFS } = await import("#web/components/blast-ui/preset-prefs.ts");
const { PresetPrefsProvider } = await import("#web/components/blast-ui/use-preset-prefs.tsx");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { ProfileScreen } = await import("./ProfileScreen.tsx");

const noop = () => undefined;
const router = { bfcacheId: "profile-screen-test", back: noop, forward: noop, refresh: noop, push: noop, replace: noop, prefetch: noop };
const KAI = { callsign: "kai", display_name: "Kai", avatar_url: null, x_handle: null, verified: false, private: false, portfolio_public: false };

test("switching between profile tools keeps one crew card row beside the keyed profile editor", async () => {
  // Keep the identity cached while the row is unmounted, as the app does.
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  client.setQueryData(cardIdentityKey("kai"), { crew: 1, edition: "quasar", published_card_id: null });
  const host = document.body.appendChild(document.createElement("div"));
  window.history.replaceState(null, "", "/@kai");
  const root = createRoot(host);
  const rows = () => Array.from(host.querySelectorAll("span")).filter((node) => node.textContent === "Quasar card").length;
  try {
    await act(async () => root.render(
      <AppRouterContext value={router}><PathnameContext value="/@kai"><PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}>
        <QueryProvider client={client}><SocialViewerProvider signedIn callsign="kai" getAccessToken={async () => "token"}>
          {/* The real editor sheet is keyed by call sign, as ProfileView passes it. */}
          <ProfileScreen data={{ own: true, pnl: { status: "loading" } }} nowMs={0} onEdit={noop} onShare={noop} profile={KAI} sheet={<span key="kai" />} />
        </SocialViewerProvider></QueryProvider>
      </PresetPrefsProvider></PathnameContext></AppRouterContext>,
    ));
    assert.equal(rows(), 1);
    for (const hash of ["#settings", "#claims", "", "#settings", ""]) {
      // The phone menu replaces the entry between tools; a plain hash change stands in for it.
      await act(async () => { window.history.replaceState(null, "", "/@kai" + hash); window.dispatchEvent(new window.Event("hashchange")); });
      assert.equal(rows(), hash ? 0 : 1, `crew card rows after ${hash || "Profile"}`);
    }
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    window.history.replaceState(null, "", "/");
  }
});
