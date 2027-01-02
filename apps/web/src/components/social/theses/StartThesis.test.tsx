import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import postcss from "postcss";

import { LISTED_COIN, thesisEligibility } from "../../../../test/fixtures/social/bonding/coin-theses-fixtures.ts";
import { marketAnswer } from "../../../../test/fixtures/social/home/market-answer.ts";
import { READY_PORTFOLIO } from "../../../../test/fixtures/social/ready-portfolio.ts";
import { installTestDom, setInputValue, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import type { UseSocialAccount } from "../use-social-account.ts";

const { window } = installTestDom();
// With a mouse a step of the window puts the focus in its field.
const { matchMedia } = window;
window.matchMedia = (query) => ({ ...matchMedia(query), matches: query.includes("pointer: fine") });
const { act } = await import("react");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { portfolioQuery } = await import("../queries.ts");
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { SocialAccountContext } = await import("../use-social-account.ts");
const { StartThesis } = await import("./StartThesis.tsx");
const { ThesisWindow } = await import("./ThesisWindow.tsx");
const { closeThesisWindow } = await import("./thesis-window.ts");

const NO_ROUTER = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} } as unknown as AppRouterInstance;
const WALLET = `0x${"b".repeat(64)}`;
const UNLISTED = `0x${"d5".repeat(32)}::drop::DROP`;
const ON_CURVE = `0x${"e6".repeat(32)}::egg::EGG`;
const account = { status: "ready", account: { account_id: "me", callsign: "jose", wallets: [{ kind: "embedded", address: WALLET }] }, refresh() {} } as unknown as UseSocialAccount;
const held = (coin_type: string, symbol: string, value_usd: string | null, verified_team = false) =>
  ({ coin_type, symbol, verified_team, name: symbol, decimals: 9, icon_url: null, presale_id: null, balance: "5000000000", value_usd, basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null });

/** Home's Theses tab for somebody who holds these coins. */
async function tab(t: TestContext, coins: readonly ReturnType<typeof held>[], { nextAtMs = null, down = false }: { nextAtMs?: number | null; down?: boolean } = {}) {
  const posts: unknown[] = [];
  const markets = { down };
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input), "https://blast.fun");
    if (init?.method === "POST") {
      posts.push(JSON.parse(String(init.body)));
      return Response.json({ error: { code: "not_eligible", message: "no", reason: "not_found_trade" } }, { status: 409 });
    }
    if (url.pathname === "/api/social/home/coins") {
      if (markets.down) return new Response("{}", { status: 400 });
      const market = marketAnswer(url.searchParams.getAll("presale"), [UNLISTED]);
      return Response.json({ ...market, coins: market.coins.map((coin) => coin.coin_type === ON_CURVE ? { ...coin, lifecycle: "live" } : coin) });
    }
    return Response.json({ ...thesisEligibility("holds"), next_at_ms: nextAtMs });
  });
  const container = document.body.appendChild(document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  const root = createRoot(container);
  const client = createTestQueryClient();
  const token = async () => "t";
  client.setQueryData(portfolioQuery(token, undefined, false, WALLET).queryKey, { ...READY_PORTFOLIO, coins: [...coins] });
  t.after(async () => {
    await act(async () => { closeThesisWindow(); root.unmount(); });
    client.clear();
    container.remove();
  });
  await act(async () => root.render(withQueryClient(client, <AppRouterContext value={NO_ROUTER}>
    <SocialViewerProvider signedIn callsign="jose" sessionIdentity="did:jose" getAccessToken={token}>
      <SocialAccountContext value={account}><ToastProvider><StartThesis frame="desktop" /><ThesisWindow /></ToastProvider></SocialAccountContext>
    </SocialViewerProvider></AppRouterContext>)));
  await act(async () => settleQueries(client));
  const button = (name: RegExp) => [...document.querySelectorAll<HTMLButtonElement>("button:enabled")].find((each) => name.test(each.getAttribute("aria-label") ?? each.textContent)) ?? null;
  return { posts, markets, button, press: (name: RegExp) => act(async () => button(name)!.click()), field: () => document.querySelector("textarea") };
}

test("who holds nothing that takes a thesis reads so in the list", async (t) => {
  const { button, press } = await tab(t, [held(UNLISTED, "DROP", null)]);
  await press(/^Post thesis$/);
  await waitFor(() => /None of your coins can have a thesis yet/.test(document.querySelector('[role="dialog"]')?.textContent ?? ""), "the list says so");
  assert.ok(button(/^DROP/) === null);
});

test("who has to wait for their next thesis sees when it opens, and cannot press", async (t) => {
  const { button } = await tab(t, [held(LISTED_COIN, "MANIFEST", "12.00")], { nextAtMs: Date.now() + 3_600_000 });
  assert.ok(button(/^Post thesis$/) === null);
  assert.match(document.body.textContent, /Your next thesis opens at \d/);
});

test("a coin whose market did not answer is not listed, and Retry asks again", async (t) => {
  const { markets, button, press } = await tab(t, [held(LISTED_COIN, "MANIFEST", "12.00")], { down: true });
  await press(/^Post thesis$/);
  await waitFor(() => button(/^Retry$/), "the failure");
  assert.match(document.querySelector('[role="dialog"]')!.textContent, /Your coins couldn’t load/);
  assert.ok(button(/^MANIFEST/) === null);
  markets.down = false;
  await press(/^Retry$/);
  await waitFor(() => button(/^MANIFEST/), "the coin");
});

test("a thesis on a coin held: its list has only coins that take one, and Back keeps the words", async (t) => {
  const { posts, button, press, field } = await tab(t, [held(UNLISTED, "DROP", "900.00"), held(ON_CURVE, "EGG", "90.00"), held(LISTED_COIN, "MANIFEST", "12.00", true)]);
  await press(/^Post thesis$/);
  await waitFor(() => button(/^MANIFEST, Verified, 5, worth \$12\.00\. Write a thesis$/), "the coins");
  assert.equal(button(/^MANIFEST/)!.querySelectorAll(".k-vb").length, 1, "its check is drawn too");
  assert.ok(button(/^(DROP|EGG)/) === null);
  await press(/^MANIFEST/);
  assert.match(document.querySelector('[role="dialog"] h2')!.textContent, /^Your thesis on.*MANIFEST$/);
  assert.ok(document.activeElement === field(), "ready to write");
  await act(async () => { setInputValue(field()!, "Adding here."); field()!.dispatchEvent(testEvent("input")); });
  await press(/^Back$/);
  assert.ok(field() === null);
  await press(/^MANIFEST/);
  assert.equal(field()!.value, "Adding here.");
  await act(async () => { field()!.dispatchEvent(testEvent("keydown", { key: "Enter" })); });
  await waitFor(() => /For holders and past traders\./.test(document.querySelector('[role="dialog"]')!.textContent), "the refusal in its own words");
  assert.deepEqual(posts, [{ coin_type: LISTED_COIN, text: "Adding here.", card: true }], "asked once: no buy is on its way");
});

/** The page with the styles that hide a desktop window, and as in a browser, nothing hidden takes the focus. */
function hideAsOnScreen(t: TestContext) {
  const rules: string[] = [];
  for (const path of ["../../blast-ui/kit/kit.css", "../../blast-ui/blast-ui.css"]) {
    postcss.parse(readFileSync(new URL(path, import.meta.url), "utf8")).walkDecls("visibility", (line) => {
      const { selector } = line.parent as postcss.Rule;
      if (/\.k-dialog\b/.test(selector)) rules.push(`${selector} { visibility: ${line.value}; }`);
    });
  }
  const style = document.head.appendChild(document.createElement("style"));
  style.textContent = rules.join("\n");
  t.after(() => style.remove());
  const { focus } = window.HTMLElement.prototype;
  t.mock.method(window.HTMLElement.prototype, "focus", function (this: HTMLElement, options?: FocusOptions) {
    if (window.getComputedStyle(this).visibility !== "hidden") focus.call(this, options);
  });
}

test("opened a second time, the window takes the keyboard again, and closing it gives the button back", async (t) => {
  const { button, press } = await tab(t, [held(LISTED_COIN, "MANIFEST", "12.00")]);
  hideAsOnScreen(t);
  const search = () => document.querySelector('[role="dialog"] input');
  for (const time of ["first", "second"]) {
    await act(async () => button(/^Post thesis$/)!.focus());
    await press(/^Post thesis$/);
    await waitFor(() => search() !== null && document.activeElement === search(), `the ${time} opening's focus`);
    await press(/^Close$/);
    await waitFor(() => document.querySelector('[role="dialog"]') === null, `the ${time} closing`);
    assert.ok(document.activeElement === button(/^Post thesis$/), `the ${time} closing`);
  }
});
