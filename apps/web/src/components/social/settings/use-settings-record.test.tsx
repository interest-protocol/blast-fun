import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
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
const { currentDevicePrefs } = await import("#web/components/blast-ui/device-prefs.ts");
const { useSettingsRecord } = await import("./use-settings-record.ts");
const { useSettingsSaver } = await import("./use-settings-saver.ts");
const { useSoundSwitch } = await import("./use-sound-switch.ts");
const { FeelProvider, useFeelSound } = await import("#web/components/blast-feel/FeelProvider.tsx");
const { resetSoundEnabledCache, soundEnabledNow } = await import("#web/components/blast-feel/feel-sound-pref.ts");
const { Switch } = await import("./SettingsSwitch.tsx");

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
      <Switch label="Sound" on={saver.shown.sound ?? false} onChange={(on) => saver.change({ patch: { sound: on } })} busy={false} />
    ) : null;
  }

  function Account({ accountId, onSettings }: { accountId: string; onSettings: boolean }) {
    const { getAccessToken } = useSocialViewer();
    const warm = useAccountSettingsSync(accountId, getAccessToken);
    return <>
      <ButtonBase onClick={warm}>Open account menu</ButtonBase>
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
  const confirmation = () => container.querySelector<HTMLButtonElement>('button[role="switch"][aria-label="Sound"]');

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
  await act(async () => { requests[1]?.resolve(Response.json({ ...ANSWER, sound: false })); });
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
  await act(async () => { requests[2]?.resolve(Response.json({ ...ANSWER, sound: false })); });
  assert.equal(confirmation()?.getAttribute("aria-checked"), "true", "the older read cannot overwrite the saved switch");
});

// This fails if opening Settings copies a sound value from a record cached before the visit
// (which may predate another device's choice) onto this device without a fresh read.
test("a record cached before the Settings visit is shown but its sound is not copied onto the device", async (t) => {
  window.localStorage.clear();
  resetSoundEnabledCache();
  const before = soundEnabledNow();
  t.mock.method(globalThis, "fetch", async () => Response.json({ ...ANSWER, sound: !before }));
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const { settingsQuery } = await import("../queries.ts");
  await client.fetchQuery(settingsQuery(async () => "carol", "carol"));
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => { root.unmount(); });
    client.clear();
  });
  let shown: unknown = null;
  function Record() {
    const { current } = useSettingsRecord(client, "carol", async () => "carol");
    shown = current?.status;
    return null;
  }
  await act(async () => { root.render(withQueryClient(client, <Record />)); });
  await waitFor(() => shown === "ready", "the cached record is shown at once");
  // Let the visit's adoption step run.
  await act(async () => {});
  await act(async () => {});
  assert.equal((globalThis.fetch as unknown as { mock: { callCount(): number } }).mock.callCount(), 1, "no read beyond the warm one");
  assert.equal(soundEnabledNow(), before, "the cached sound is not copied onto the device");
});

test("a menu-warmed settings read preserves a later device sound choice during and after a failed save", async (t) => {
  const requests: { method: string | undefined; resolve(response: Response): void }[] = [];
  t.mock.method(globalThis, "fetch", (url: string, init?: RequestInit) => {
    assert.equal(url, "/api/social/me/settings");
    return new Promise<Response>((resolve) => { requests.push({ method: init?.method, resolve }); });
  });
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const container = document.createElement("div");
  const root = createRoot(container);
  window.localStorage.setItem("blast.sound", "true");
  window.sessionStorage.setItem("blast.settingsSynced", "alice:3");
  resetSoundEnabledCache();
  t.after(async () => {
    await act(async () => { root.unmount(); });
    client.clear();
  });

  function Page({ onSettings }: { onSettings: boolean }) {
    const { getAccessToken } = useSocialViewer();
    const warm = useAccountSettingsSync("alice", getAccessToken);
    const toggle = useSoundSwitch();
    const { soundEnabled } = useFeelSound();
    return <>
      <ButtonBase onClick={warm}>Open account menu</ButtonBase>
      <Switch label="Sound" on={soundEnabled} onChange={toggle} busy={false} />
      {onSettings && <SettingsPage />}
    </>;
  }
  function SettingsPage() {
    const { getAccessToken } = useSocialViewer();
    const { current } = useSettingsRecord(client, "alice", getAccessToken);
    return current?.status === "ready" ? <span>Settings loaded</span> : null;
  }
  const show = (onSettings: boolean) => act(async () => {
    root.render(withQueryClient(client,
      <SocialViewerProvider signedIn accountId="alice" callsign="alice" getAccessToken={async () => "alice"}>
        <FeelProvider><Page onSettings={onSettings} /></FeelProvider>
      </SocialViewerProvider>,
    ));
  });
  const sound = () => container.querySelector<HTMLButtonElement>('button[aria-label="Sound"]');

  await show(false);
  await act(async () => { container.querySelector("button")?.click(); });
  assert.equal(requests[0]?.method, "GET");
  await act(async () => { requests[0]?.resolve(Response.json(ANSWER)); });

  await act(async () => { sound()?.click(); });
  assert.equal(sound()?.getAttribute("aria-checked"), "false");
  assert.equal(requests[1]?.method, "PUT");
  await show(true);
  assert.match(container.textContent ?? "", /Settings loaded/);
  assert.equal(requests.length, 2, "Settings reuses the warmed GET while the PUT is pending");
  assert.equal(sound()?.getAttribute("aria-checked"), "false");

  await act(async () => { requests[1]?.resolve(Response.json({ error: { code: "service_unavailable" } }, { status: 503 })); });
  await show(false);
  await show(true);
  assert.equal(sound()?.getAttribute("aria-checked"), "false", "a failed save still keeps the device choice");
});

test("an explorer saved while Settings reads again is kept when that read fails", async (t) => {
  const reads: ((response: Response) => void)[] = [];
  t.mock.method(globalThis, "fetch", (_url: string, init?: RequestInit) => init?.method === "PUT"
    ? new Promise<Response>(() => undefined)
    : new Promise<Response>((resolve) => { reads.push(resolve); }));
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const container = document.createElement("div");
  const root = createRoot(container);
  resetSoundEnabledCache();
  t.after(async () => { await act(async () => { root.unmount(); }); client.clear(); });
  function Page() {
    const { getAccessToken } = useSocialViewer();
    useSettingsRecord(client, "alice", getAccessToken);
    const toggle = useSoundSwitch();
    return <ButtonBase onClick={() => toggle(false)}>Sound</ButtonBase>;
  }
  await act(async () => {
    root.render(withQueryClient(client,
      <SocialViewerProvider signedIn accountId="alice" callsign="alice" getAccessToken={async () => "alice"}>
        <FeelProvider><Page /></FeelProvider>
      </SocialViewerProvider>,
    ));
  });
  // The sound's save is on its way, so an account without a sound is read a second time.
  await act(async () => { container.querySelector("button")?.click(); });
  await act(async () => { reads[0]!(Response.json({ ...ANSWER, sound: null })); });
  await waitFor(() => reads.length === 2, "the second read");
  client.setQueryData(queryKeys.me.settings("alice"), { ...ANSWER, sound: null, explorer: "suivision" });
  await act(async () => { reads[1]!(Response.json({ error: { code: "service_unavailable" } }, { status: 503 })); });
  await waitFor(() => currentDevicePrefs().explorer === "suivision", "the explorer saved meanwhile");
});
