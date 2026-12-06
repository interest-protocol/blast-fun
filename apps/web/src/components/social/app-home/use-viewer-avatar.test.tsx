import assert from "node:assert/strict";
import test from "node:test";

import type { SocialMeAccount } from "@blast/core/web/contracts/me.ts";

import { installTestDom, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AccountFace } = await import("#web/components/blast-ui/blocks/home/AccountFace.tsx");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { SocialAccountContext } = await import("../use-social-account.ts");
const { useViewerAvatar } = await import("./use-viewer-avatar.ts");

const PHOTO = "https://cdn.example/portrait.webp";
const NO_PHOTO = "https://cdn.example/failed-portrait.webp";

const HOLDER: SocialMeAccount = {
  account_id: "00000000-0000-4000-8000-000000000001",
  kind: "member",
  callsign: "holder",
  avatar_url: PHOTO,
  display_name: null,
  x_handle: null,
  verified: true,
  onboarding: { shown: true, completed: true },
  privacy: "private",
  sharing_since_ms: null,
  wallets: [],
};

function Face() {
  const avatar = useViewerAvatar();
  return <AccountFace card={avatar.card} size={24} src={avatar.src}>Account icon</AccountFace>;
}

test("Home's account controls show only the current viewer's owned ring and keep it through a failed portrait", async (t) => {
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const url = new URL(input, "http://localhost");
    assert.equal(url.pathname, "/api/social/card-identities");
    const callsign = url.searchParams.get("callsigns");
    assert.ok(callsign);
    requests.push(callsign);
    return Response.json({
      [callsign]: callsign === "holder" ? { crew: 7, edition: "quasar", published_card_id: null } : null,
    });
  });
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const container = dom.document.createElement("div");
  dom.document.body.append(container);
  const root = createRoot(container);
  const show = (account: SocialMeAccount | null) => act(async () => root.render(
    <QueryProvider client={client}>
      <SocialAccountContext value={{ status: account ? "ready" : "signed_out", account, refresh: () => undefined }}>
        <Face />
        <Face />
      </SocialAccountContext>
    </QueryProvider>,
  ));
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    client.clear();
  });

  await show(null);
  assert.match(container.textContent, /Account icon/);
  assert.equal(requests.length, 0);

  await show(HOLDER);
  await waitFor(() => container.querySelectorAll('img[src="/social/card-rings/quasar.svg"]').length === 2, "both Home ring images");
  assert.equal(container.querySelectorAll(`img[src="${PHOTO}"]`).length, 2);
  assert.deepEqual(requests, ["holder"]);

  await show({ ...HOLDER, avatar_url: NO_PHOTO });
  const failing = container.querySelector(`img[src="${NO_PHOTO}"]`);
  assert.ok(failing);
  await act(async () => { failing.dispatchEvent(testEvent("error", { bubbles: false })); });
  assert.equal(container.querySelectorAll('[data-card-edition="quasar"] [data-avatar="generated"]').length, 1);

  await show({ ...HOLDER, account_id: "00000000-0000-4000-8000-000000000002", kind: "new", callsign: "other", avatar_url: null });
  assert.equal(container.querySelector("[data-card-edition]"), null, "previous owner's ring never flashes during the switch");
  await waitFor(() => requests.includes("other"), "the second account's ownership lookup");
  assert.equal(container.querySelector("[data-card-edition]"), null);
  assert.match(container.textContent, /Account icon/);

  await show(HOLDER);
  assert.equal(container.querySelectorAll('[data-card-edition="quasar"]').length, 2);
  assert.deepEqual(requests, ["holder", "other"]);
});
