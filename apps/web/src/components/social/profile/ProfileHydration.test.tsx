import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom, recordAnimations, setInputValue, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { queryKeys } from "#web/lib/query/keys.ts";

const { document } = installTestDom();
Object.defineProperty(document, "oninput", { value: null, configurable: true });
const motion = recordAnimations();
const { act } = await import("react");
const { createRoot, hydrateRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime.js");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime.js");
const { renderToString } = await import("react-dom/server");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { ShellPortfolioProvider } = await import("#web/components/social/shell-portfolio-context.tsx");
const { NO_SHELL_PORTFOLIO } = await import("#web/components/social/shell-portfolio-context-model.ts");
const { HeaderExtrasProvider } = await import("#web/components/blast-ui/header-extras.tsx");
const { PROFILE_PNL } = await import("../../../../test/fixtures/social/profile/pnl-fixtures.ts");
const { PORTFOLIO } = await import("../../../../test/fixtures/workspace/parity-fixtures.ts");
const { ProfileView } = await import("#web/app/(app)/(social)/crew/_profile/ProfileView.tsx");
const { SocialViewerProvider } = await import("../SignInGate");
const { SocialAccountContext } = await import("../use-social-account");
const { PRESET_DEFAULT_PREFS } = await import("#web/components/blast-ui/preset-prefs.ts");
const { PresetPrefsProvider } = await import("#web/components/blast-ui/use-preset-prefs.tsx");

const profile = { callsign: "kai", display_name: "Kai", avatar_url: null, x_handle: null, verified: false, private: false, portfolio_public: true };
const router = { bfcacheId: "hydration-test", push() {}, replace() {}, refresh() {}, prefetch() {}, back() {}, forward() {} };

const address = "0x" + "a".repeat(64);
const account = {
  ...profile, account_id: "kai", kind: "new" as const, privacy: "private" as const, sharing_since_ms: null,
  onboarding: { shown: true, completed: true },
  wallets: [{ address, kind: "embedded" as const, linked_at_ms: 1 }],
};

/** The signed-in shell around `/@kai`, before and after the session is back. */
function page(client: ReturnType<typeof createTestQueryClient>, pending = false, x: string | null = null) {
  return (
    <AppRouterContext value={router}><PathnameContext value="/@kai"><QueryProvider client={client}>
      <PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}>
      <SocialAccountContext value={{ status: pending ? "loading" : "ready", account: pending ? null : { ...account, x_handle: x }, refresh() {} }}>
        <SocialViewerProvider getAccessToken={async () => "test"} signedIn={!pending} sessionPending={pending} callsign={pending ? null : "kai"}>
          <HeaderExtrasProvider><ShellPortfolioProvider value={NO_SHELL_PORTFOLIO}><ProfileView nowMs={0} profile={{ ...profile, x_handle: x }} /></ShellPortfolioProvider></HeaderExtrasProvider>
        </SocialViewerProvider>
      </SocialAccountContext>
      </PresetPrefsProvider>
    </QueryProvider></PathnameContext></AppRouterContext>
  );
}

test("session restoration goes from the shared skeleton directly to owner controls and Created, then fills crew and counts", async (t) => {
  t.mock.method(globalThis, "fetch", (input: RequestInfo | URL) =>
    String(input).includes("/api/social/profiles/kai?include_bio=1")
      ? Promise.resolve(Response.json({ ...profile, portfolio_public: false, as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 } }))
      : new Promise<Response>(() => {}));
  const client = createTestQueryClient();
  client.setQueryData(queryKeys.me.presales(true), { created: [], positions: [], watchlist: [], coins: [], vestings: [] });
  const snapshot = { ...PORTFOLIO, wallet_sync: PROFILE_PNL.wallet_sync };
  const summary = [...queryKeys.me.portfolioRead(), "wallet", address];
  const full = [...queryKeys.me.portfolioRead(undefined, false), "wallet", address];
  const tree = (pending: boolean) => page(client, pending);
  const container = document.createElement("div");
  document.body.append(container);
  container.innerHTML = renderToString(tree(true));
  const hydrationErrors: unknown[] = [];
  let root: ReturnType<typeof hydrateRoot>;
  await act(async () => { root = hydrateRoot(container, tree(true), { onRecoverableError: (error) => hydrationErrors.push(error) }); });
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  async function render(pending: boolean) {
    await act(async () => root.render(tree(pending)));
  }
  assert.deepEqual(hydrationErrors, []);
  assert.ok(container.querySelector('[aria-busy="true"][aria-label="Loading profile"]'));
  assert.equal(container.querySelector('[data-gated="sign-in"]'), null);

  // The counts are a read of their own, so the skeleton holds their width until they land.
  assert.match(container.textContent ?? "", /000 followers/);
  await render(false);
  assert.equal(container.querySelector('[aria-busy="true"][aria-label="Loading profile"]'), null);
  assert.ok(container.querySelector('[aria-busy="true"][aria-label="Loading positions"]'));
  const actions = [...container.querySelectorAll("button")].map((button) => button.textContent);
  assert.ok(actions.includes("Edit"), `the owner's own actions: ${actions.join(", ")}`);
  assert.ok(actions.includes("Share"));
  assert.equal(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent, "Positions", "owners still open on their holdings");
  assert.equal(container.querySelector('[data-gated="sign-in"]'), null);
  await act(async () => {
    client.setQueryData(summary, { ...snapshot, coins: null });
    client.setQueryData(queryKeys.me.pnl(address), { ...PROFILE_PNL, wallet: address });
    client.setQueryData(queryKeys.me.connections.counts("kai", "kai"), { followers: 128, following: 42 });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.match(container.textContent ?? "", /128 followers·42 following/);
  assert.equal(client.getQueryState(full)?.fetchStatus, "fetching", "Profile requests full holdings even while the drawer is closed");
  await act(async () => {
    client.setQueryData(full, snapshot);
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  assert.match(container.textContent ?? "", /KSTL/);
  assert.equal(container.querySelector('[aria-label="Loading positions"]'), null);
  assert.match(container.textContent ?? "", /−\$170.00/);
  assert.ok([...container.querySelectorAll("button")].some(button => button.textContent === "PnL card"), "the PnL card opens from the record");
  assert.equal(client.getQueryState(queryKeys.me.presales()), undefined);
  // Everything is public: the wallet card has no visitors switch and no private-account line.
  assert.doesNotMatch(container.textContent ?? "", /Visitors see portfolio|Hidden from visitors/);
  const action = (label: string) => [...container.querySelectorAll("button")].find(button => button.textContent === label);
  const preview = action("Preview");
  assert.ok(preview);
  await act(async () => preview.click());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 15)); });
  assert.match(container.textContent ?? "", /Kai/);
  // The public view: everyone sees the record, never the owner's controls or holdings.
  assert.doesNotMatch(container.textContent ?? "", /KSTL|Sell|Created|Edit/);
  assert.match(container.textContent ?? "", /PnL and trades are private/);
  assert.equal(container.querySelector('[aria-label="Trading record"]'), null);
  assert.equal(container.querySelector("#profile-link-history"), null);
  const exit = action("Exit preview");
  assert.ok(exit);
  await act(async () => exit.click());
  assert.equal(container.querySelector("#profile-link-profile")?.getAttribute("aria-current"), "page");
  const presales = container.querySelector<HTMLAnchorElement>("#profile-link-presales");
  assert.ok(presales, "Presales is a page in the profile menu");
  await act(async () => { presales.click(); await import("#web/app/(app)/(social)/crew/_profile/ProfilePresales.tsx"); });
  await waitFor(() => [...container.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Created"), "Presales page");
  const created = [...container.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Created");
  assert.ok(created, "the owner can reach created presales from Profile");
  const tabs = container.querySelector('[role="tablist"][aria-label="Your presales"]');
  assert.deepEqual(Array.from(tabs?.querySelectorAll('[role="tab"]') ?? [], tab => tab.textContent),
    ["Backed", "Created", "Record", "Following"]);
  assert.equal(tabs?.querySelector('[aria-selected="true"]')?.textContent, "Backed");
  await act(async () => created.click());
  assert.equal(created.getAttribute("aria-selected"), "true");
  assert.equal(container.querySelector("#presales-created-panel")?.hasAttribute("hidden"), false);
  assert.equal(client.getQueryState(queryKeys.me.presales())?.fetchStatus, "fetching");
  assert.equal(client.getQueryState(queryKeys.me.accountHistory(address)), undefined);
  const history = container.querySelector<HTMLAnchorElement>("#profile-link-history");
  assert.ok(history);
  await act(async () => {
    history.click();
    await import("#web/app/(app)/(social)/crew/_profile/ProfileHistory.tsx");
  });
  assert.equal(history.getAttribute("aria-current"), "page");
  assert.equal(client.getQueryState(queryKeys.me.accountHistory(address))?.fetchStatus, "fetching");
});

test("a save on its way outlives a preview, and a refused one comes back with its draft", async (t) => {
  let answer: ((response: Response) => void) | undefined;
  let signal: AbortSignal | null | undefined;
  const previews: ((response: Response) => void)[] = [];
  const edit = { callsign: "kai", display_name: "Kai", picture: "none", avatar_url: null, source_avatar_url: null, upload_available: true, links: {} as { telegram?: string } };
  t.mock.method(globalThis, "fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "PUT") {
      signal = init.signal;
      return new Promise<Response>(resolve => { answer = resolve; });
    }
    if (String(input).includes("/api/social/me/profile")) return Promise.resolve(Response.json(edit));
    return new Promise<Response>(resolve => { if (String(input).includes("/api/social/profiles/kai?")) previews.push(resolve); });
  });
  const client = createTestQueryClient();
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  await act(async () => root.render(page(client)));
  const press = async (label: string) => {
    const button = [...document.querySelectorAll("button")].find(({ textContent }) => textContent?.trim() === label);
    assert.ok(button, label);
    await act(async () => { button.focus(); button.click(); });
    await act(async () => motion.finishAll());
  };
  const telegram = () => document.querySelector<HTMLInputElement>("#edit-profile-telegram");
  await press("Add links");
  await act(async () => {
    setInputValue(telegram()!, "kai_moreno");
    telegram()!.dispatchEvent(testEvent("input", { bubbles: true }));
  });
  await press("Save");
  assert.equal(document.activeElement?.textContent, "Edit", "the pressed button is gone, so focus lands on Edit");
  // Looking again while it is out, and closing, keeps the draft too.
  await press("Edit");
  assert.equal(telegram()?.value, "kai_moreno");
  await act(async () => document.querySelector<HTMLButtonElement>('[role="dialog"] [aria-label="Close"]')!.click());
  await act(async () => motion.finishAll());
  assert.ok(container.querySelector('a[href="https://t.me/kai_moreno"]'), "the page shows the link at once");

  await press("Preview");
  assert.equal(signal?.aborted, false);
  await act(async () => { answer!(Response.json({ error: { code: "blocked_term" } }, { status: 422 })); await new Promise(resolve => setTimeout(resolve, 5)); });
  await act(async () => motion.finishAll());
  assert.equal(telegram()?.value, "kai_moreno");
  assert.match(document.querySelector('[role="dialog"]')?.textContent ?? "", /a word that is not allowed/);
  assert.equal(container.querySelector('a[href="https://t.me/kai_moreno"]'), null, "the page takes the refused link back");

  // Preview asks for the public page while the retry is out: the answer from before the save is not shown.
  await press("Save");
  await press("Preview");
  const asked = previews.length;
  await act(async () => { edit.links = { telegram: "kai_moreno" }; answer!(Response.json(edit)); await new Promise(resolve => setTimeout(resolve, 5)); });
  assert.equal(previews.length, asked + 1);
  const seen = (links?: object) => Response.json({ ...profile, links, as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 } });
  await act(async () => { previews.at(-1)!(seen({ telegram: "kai_moreno" })); previews.at(-2)!(seen()); await new Promise(resolve => setTimeout(resolve, 5)); });
  assert.ok(container.querySelector('a[href="https://t.me/kai_moreno"]'), "the preview shows the saved link");

  // What a save takes away leaves an open preview too, even when the public page cannot be read again.
  await press("Exit preview");
  await press("Edit");
  await act(async () => {
    setInputValue(telegram()!, "");
    telegram()!.dispatchEvent(testEvent("input", { bubbles: true }));
  });
  await press("Save");
  await press("Preview");
  await act(async () => { previews.at(-1)!(seen({ telegram: "kai_moreno" })); await new Promise(resolve => setTimeout(resolve, 5)); });
  assert.ok(container.querySelector('a[href="https://t.me/kai_moreno"]'), "the save is still out");
  await act(async () => { edit.links = {}; answer!(Response.json(edit)); await new Promise(resolve => setTimeout(resolve, 5)); });
  await act(async () => { previews.at(-1)!(Response.json({ error: { code: "service_unavailable" } }, { status: 503 })); await new Promise(resolve => setTimeout(resolve, 5)); });
  assert.ok(!container.querySelector('a[href="https://t.me/kai_moreno"]'));
});

test("Hide my X takes the X link off the page at once, and showing it brings the link back", async (t) => {
  const edit = { callsign: "kai", display_name: "Kai", picture: "none", avatar_url: null, source_avatar_url: null, upload_available: true, hide_x: false };
  const sent: unknown[] = [];
  let answer: (() => void) | undefined;
  t.mock.method(globalThis, "fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname !== "/api/social/me/profile") return new Promise<Response>(() => {});
    assert.equal(url.searchParams.get("include_hide_x"), "1");
    if (init?.method !== "PUT") return Promise.resolve(Response.json(edit));
    const change = JSON.parse(String(init.body));
    sent.push(change);
    return new Promise<Response>(resolve => { answer = () => resolve(Response.json(Object.assign(edit, change))); });
  });
  const client = createTestQueryClient();
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  await act(async () => root.render(page(client, false, "kai_x")));
  const link = () => container.querySelector('a[href="https://x.com/kai_x"]');
  const press = async (find: () => HTMLElement | undefined | null, name: string) => {
    const button = await waitFor(find, name);
    await act(async () => { button.focus(); button.click(); });
    await act(async () => motion.finishAll());
  };
  const named = (label: string) => () => [...document.querySelectorAll("button")].find(({ textContent }) => textContent?.trim() === label);
  const flip = () => document.querySelector<HTMLElement>('[role="switch"][aria-label="Hide my X, @kai_x"]:not([data-disabled])');
  const toggle = async () => {
    await press(named("Edit"), "Edit");
    await press(flip, "Hide my X");
    await press(named("Save"), "Save");
  };
  assert.ok(link());
  await toggle();
  assert.equal(link(), null, "gone before the server answers");
  await act(async () => { answer!(); await new Promise(resolve => setTimeout(resolve, 5)); });
  assert.equal(link(), null, "and it stays gone");
  await toggle();
  await act(async () => { answer!(); await new Promise(resolve => setTimeout(resolve, 5)); });
  assert.ok(link());
  assert.deepEqual(sent, [{ hide_x: true }, { hide_x: false }]);
});
