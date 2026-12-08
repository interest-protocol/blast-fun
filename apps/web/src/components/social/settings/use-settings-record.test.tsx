import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_NOTIFICATION_PREFERENCES } from "@blast/core/web/contracts/settings.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useSocialViewer, SocialViewerProvider } = await import("../SignInGate.tsx");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { useAccountSettingsSync } = await import("./use-account-settings-sync.ts");
const { useSettingsRecord } = await import("./use-settings-record.ts");
const { useSettingsSaver } = await import("./use-settings-saver.ts");
const { Switch } = await import("./Switch.tsx");

const ANSWER = {
  privacy: "public",
  sharing_since_ms: null,
  commit_too_coin_type: null,
  public_portfolio: false,
  explorer: "suiscan",
  sound: true,
  blast_mode_confirm_actions: true,
  notifications: DEFAULT_NOTIFICATION_PREFERENCES,
} as const;

test("Settings reuses the authenticated menu read and switches to the correct account", async (t) => {
  const requests: { authorization: string | null; method: string | undefined; resolve(response: Response): void }[] = [];
  t.mock.method(globalThis, "fetch", (url: string, init?: RequestInit) => {
    assert.equal(url, "/api/social/me/settings");
    assert.equal(init?.cache, "no-store");
    return new Promise<Response>((resolve) => {
      requests.push({ authorization: new Headers(init?.headers).get("authorization"), method: init?.method, resolve });
    });
  });
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => { root.unmount(); });
    client.clear();
  });

  function SettingsControl({ accountId }: { accountId: string }) {
    const { getAccessToken } = useSocialViewer();
    const { current, setStored } = useSettingsRecord(client, accountId, getAccessToken);
    const saver = useSettingsSaver({
      accountId,
      stored: current?.status === "ready" ? current.settings : null,
      getAccessToken,
      onStored: setStored,
      onFailed: assert.fail,
    });
    return saver.shown ? (
      <Switch label="Confirm Blast mode trades" on={saver.shown.blast_mode_confirm_actions} onChange={(on) => saver.change({ patch: { blast_mode_confirm_actions: on } })} busy={false} />
    ) : null;
  }

  function Account({ accountId, onSettings }: { accountId: string; onSettings: boolean }) {
    const { getAccessToken } = useSocialViewer();
    const warm = useAccountSettingsSync(accountId, getAccessToken);
    return <>
      <button onClick={warm}>Open account menu</button>
      {onSettings && <SettingsControl accountId={accountId} />}
    </>;
  }

  const show = (accountId: string, onSettings: boolean) => {
    window.sessionStorage.setItem("blast.settingsSynced", `${accountId}:3`);
    return act(async () => {
      root.render(withQueryClient(client,
        <SocialViewerProvider signedIn accountId={accountId} sessionIdentity={accountId} getAccessToken={async () => accountId}>
          <Account accountId={accountId} onSettings={onSettings} />
        </SocialViewerProvider>,
      ));
    });
  };
  const confirmation = () => container.querySelector<HTMLButtonElement>('button[role="switch"][aria-label="Confirm Blast mode trades"]');

  await show("alice", false);
  assert.equal(requests.length, 0, "a reload preserves the shell sync marker");
  await act(async () => { container.querySelector("button")?.click(); });
  assert.deepEqual(requests.map((request) => request.authorization), ["Bearer alice"]);
  await act(async () => { requests[0]?.resolve(Response.json(ANSWER)); });

  await show("alice", true);
  await waitFor(confirmation, "Alice's cached trade confirmation");
  assert.equal(confirmation()?.getAttribute("aria-checked"), "true");
  assert.equal(requests.length, 1, "an entry read within the freshness window uses the menu response");

  await show("bob", false);
  await act(async () => { container.querySelector("button")?.click(); });
  await show("bob", true);
  assert.equal(confirmation(), null, "Alice's saved state is hidden during Bob's read");
  assert.deepEqual(requests.map((request) => request.authorization), ["Bearer alice", "Bearer bob"], "Settings joins Bob's in-flight menu read");
  await act(async () => { requests[1]?.resolve(Response.json({ ...ANSWER, blast_mode_confirm_actions: false })); });
  await waitFor(confirmation, "Bob's saved trade confirmation");
  assert.equal(confirmation()?.getAttribute("aria-checked"), "false");

  await show("bob", false);
  await client.invalidateQueries({ queryKey: queryKeys.me.settings("bob"), refetchType: "none" });
  await show("bob", true);
  assert.equal(requests[2]?.method, "GET", "a stale record refreshes on entry");
  assert.equal(confirmation()?.getAttribute("aria-checked"), "false", "the known control stays editable during a refresh");
  await act(async () => { confirmation()?.click(); });
  assert.equal(requests[3]?.method, "PUT");
  await act(async () => { requests[3]?.resolve(Response.json(ANSWER)); });
  await act(async () => { requests[2]?.resolve(Response.json({ ...ANSWER, blast_mode_confirm_actions: false })); });
  assert.equal(confirmation()?.getAttribute("aria-checked"), "true", "the older read cannot overwrite the saved switch");
});
