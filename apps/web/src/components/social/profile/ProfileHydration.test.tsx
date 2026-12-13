import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { queryKeys } from "#web/lib/query/keys.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { hydrateRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime.js");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime.js");
const { renderToString } = await import("react-dom/server");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { ProfileView } = await import("../ProfileView");
const { SocialViewerProvider } = await import("../SignInGate");
const { SocialAccountContext } = await import("../use-social-account");
const { PRESET_DEFAULT_PREFS } = await import("#web/components/blast-ui/preset-prefs.ts");
const { PresetPrefsProvider } = await import("#web/components/blast-ui/use-preset-prefs.tsx");

const profile = { callsign: "kai", display_name: "Kai", avatar_url: null, x_handle: null, verified: false, private: false, portfolio_public: true };
const router = { bfcacheId: "hydration-test", push() {}, replace() {}, refresh() {}, prefetch() {}, back() {}, forward() {} };

test("session restoration goes from the shared skeleton directly to owner controls and Created, then fills crew and counts", async (t) => {
  t.mock.method(globalThis, "fetch", () => new Promise<Response>(() => {}));
  const client = createTestQueryClient();
  client.setQueryData(queryKeys.me.presales(true), { created: [], positions: [], watchlist: [], coins: [], vestings: [] });
  const container = document.createElement("div");
  document.body.append(container);
  container.innerHTML = renderToString(tree(true));
  const hydrationErrors: unknown[] = [];
  let root: ReturnType<typeof hydrateRoot>;
  await act(async () => { root = hydrateRoot(container, tree(true), { onRecoverableError: (error) => hydrationErrors.push(error) }); });
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  function tree(pending: boolean) {
    return (
      <AppRouterContext value={router}><PathnameContext value="/@kai"><QueryProvider client={client}>
        <PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}>
        <SocialAccountContext value={{ status: "loading", account: null, refresh() {} }}>
          <SocialViewerProvider signedIn={!pending} sessionPending={pending} callsign={pending ? null : "kai"}>
            <ProfileView nowMs={0} profile={profile} />
          </SocialViewerProvider>
        </SocialAccountContext>
        </PresetPrefsProvider>
      </QueryProvider></PathnameContext></AppRouterContext>
    );
  }
  async function render(pending: boolean) {
    await act(async () => root.render(tree(pending)));
  }
  assert.deepEqual(hydrationErrors, []);
  assert.ok(container.querySelector('[aria-busy="true"][aria-label="Loading profile"]'));
  assert.equal(container.querySelector('[data-gated="sign-in"]'), null);

  // The counts are a read of their own, so the skeleton holds their width until they land.
  assert.match(container.textContent ?? "", /000 followers/);
  await render(false);
  assert.equal(container.querySelector('[aria-busy="true"]'), null);
  const actions = [...container.querySelectorAll("button")].map((button) => button.textContent);
  assert.ok(actions.includes("Edit"), `the owner's own actions: ${actions.join(", ")}`);
  assert.ok(actions.includes("Share"));
  assert.equal(container.querySelector('[role="tab"][aria-selected="true"]')!.textContent, "Positions");
  assert.equal(container.querySelector('[data-gated="sign-in"]'), null);
  await act(async () => {
    client.setQueryData(queryKeys.me.connections.counts("kai", "kai"), { followers: 128, following: 42 });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.match(container.textContent ?? "", /128 followers·42 following/);
});
