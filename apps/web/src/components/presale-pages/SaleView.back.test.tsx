import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom, waitFor } from "../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { HeaderExtrasProvider, useHeaderExtras } = await import("#web/components/blast-ui/header-extras.tsx");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SaleTransition } = await import("./SaleTransition");
const { SaleView } = await import("./SaleView");
const { fixtureDetail, FIXTURE_NOW } = await import("../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts");

/** The shell's header, where every presale and every coin puts its way back. */
function HeaderBack() {
  return <header>{useHeaderExtras().lead}</header>;
}

const page = (detail: ReturnType<typeof fixtureDetail>) => <HeaderExtrasProvider>
  <HeaderBack /><SaleView key={detail.presale.presale_id} detail={detail} nowMs={FIXTURE_NOW} viewerEntry={null} />
</HeaderExtrasProvider>;

test("the detail back link returns to the exact Home view after a client-side navigation", async (t) => {
  const detail = fixtureDetail("mrdn");
  const entries = [
    { url: "http://127.0.0.1/?w=7d&sort=volume", index: 0 },
    { url: `http://127.0.0.1/presale/${detail.presale.presale_id}`, index: 1 },
  ];
  const navigation = Object.assign(new window.EventTarget(), { currentEntry: entries[0], entries: () => entries });
  Object.assign(window, { navigation });
  window.history.replaceState(null, "", entries[0].url);
  const originalBack = window.history.back;
  let returns = 0;
  window.history.back = () => { returns += 1; };
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount()); container.remove();
    window.history.back = originalBack;
    Reflect.deleteProperty(window, "navigation");
  });
  await act(async () => root.render(page(detail)));
  assert.equal(container.querySelector("header a"), null, "Next can render the detail before the navigation commits");
  await act(async () => {
    window.history.pushState(null, "", entries[1].url);
    navigation.currentEntry = entries[1];
    navigation.dispatchEvent(new window.Event("currententrychange"));
  });
  const link = container.querySelector<HTMLAnchorElement>("header a")!;
  assert.equal(link.getAttribute("href"), "/?w=7d&sort=volume");
  await act(async () => link.click());
  assert.equal(returns, 1);
});

test("every presale has the coin page's one way back, in the header and nowhere else", async (t) => {
  Reflect.deleteProperty(window, "navigation");
  window.sessionStorage.clear();
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const open = async (key: string, from: string | null) => {
    const detail = fixtureDetail(key);
    const to = `http://127.0.0.1/presale/${detail.presale.presale_id}`;
    window.history.replaceState(null, "", to);
    window.sessionStorage.clear();
    if (from) window.sessionStorage.setItem("blast:list-origin", JSON.stringify({ from, fromLength: window.history.length - 1, to, at: Date.now() }));
    await act(async () => root.render(null));
    await act(async () => root.render(page(detail)));
    // A phone's arrow at the start of a trading sale's own header goes to the same place; it has a test of its own.
    const arrows = [...container.querySelectorAll<HTMLAnchorElement>("[data-coin-back] [data-page-return]")];
    assert.equal(arrows.length > 0, detail.presale.phase === "trading");
    assert.ok(arrows.every(link => link.getAttribute("href") === (from ? "/?w=7d" : "/")));
    const links = [...container.querySelectorAll<HTMLAnchorElement>("[data-page-return]")].filter(link => !arrows.includes(link));
    assert.ok(links.every(link => link.closest("header") && link.dataset.pageReturn === "header"));
    return [detail.presale.phase, ...links.map(link => `${link.textContent} ${link.getAttribute("href")}`)];
  };
  for (const [key, phase] of [["kstl", "trading"], ["mrdn", "open"], ["sabl", "pending"], ["cblt", "funded"], ["hlcn", "cancelled"]]) {
    assert.deepEqual(await open(key!, null), [phase], "a direct visit has no page to go back to");
    assert.deepEqual(await open(key!, "http://127.0.0.1/?w=7d"), [phase, "Home /?w=7d"]);
  }
});

test("contextual Back works without the Navigation API and retains the originating Home controls", async (t) => {
  Reflect.deleteProperty(window, "navigation");
  const detail = fixtureDetail("mrdn");
  const from = "http://127.0.0.1/?src=watchlist&w=7d&sort=volume";
  const destination = `http://127.0.0.1/presale/${detail.presale.presale_id}`;
  window.history.replaceState(null, "", from);
  const fromLength = window.history.length;
  window.history.pushState({ __NA: true }, "", destination);
  window.sessionStorage.setItem("blast:list-origin", JSON.stringify({ from, fromLength, to: destination, at: Date.now() }));
  const originalBack = window.history.back;
  let returns = 0;
  window.history.back = () => { returns++; };
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); window.history.back = originalBack; });
  await act(async () => root.render(page(detail)));
  const link = container.querySelector<HTMLAnchorElement>("header a")!;
  assert.equal(link.textContent, "Home");
  assert.equal(link.getAttribute("href"), "/?src=watchlist&w=7d&sort=volume");
  assert.equal(window.history.state.__NA, true);
  await act(async () => link.click());
  assert.equal(returns, 1);
});

test("the way back stays while a presale opens under the reader", async (t) => {
  const detail = fixtureDetail("sabl");
  const from = "http://127.0.0.1/?w=7d";
  const to = `http://127.0.0.1/presale/${detail.presale.presale_id}`;
  window.history.replaceState(null, "", to);
  window.sessionStorage.setItem("blast:list-origin", JSON.stringify({ from, fromLength: window.history.length - 1, to, at: Date.now() }));
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const client = createTestQueryClient();
  // The refresh waits for the test, so the skeleton is still there to be seen on a slow run.
  const refresh = Promise.withResolvers<void>();
  t.mock.method(client, "invalidateQueries", () => refresh.promise);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const show = (phase: typeof detail.presale.phase) => act(async () => root.render(withQueryClient(client, <HeaderExtrasProvider>
    <HeaderBack />
    <SaleTransition sale={{ ...detail.presale, phase }}><SaleView detail={{ ...detail, presale: { ...detail.presale, phase } }} nowMs={FIXTURE_NOW} viewerEntry={null} /></SaleTransition>
  </HeaderExtrasProvider>)));
  const back = () => container.querySelector("header a")?.getAttribute("href");
  await show("pending");
  assert.equal(back(), "/?w=7d");
  await show("open");
  assert.ok(container.querySelector('[data-sale-transition="loading"]'));
  assert.equal(back(), "/?w=7d", "while the skeleton stands over the page");
  refresh.resolve();
  await waitFor(() => container.querySelector('[data-sale-transition="ready"]') !== null, "the opened presale");
  assert.equal(back(), "/?w=7d");
});
