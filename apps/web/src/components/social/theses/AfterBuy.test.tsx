import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { wordsOf } from "../../../../test/fixtures/generated-picture.ts";
import { LISTED_COIN } from "../../../../test/fixtures/social/bonding/coin-theses-fixtures.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { AfterBuy } = await import("./AfterBuy.tsx");
const { closeThesisWindow, thesisWindow } = await import("./thesis-window.ts");
const { turnOffBlastMode, turnOnBlastMode } = await import("#web/components/blast-ui/blocks/home/desktop/blast-mode-switch.ts");
const { useWarmThesisTurn } = await import("./use-theses.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { showToast } = await import("#web/components/blast-ui/show-toast.tsx");
const { showFailedTrade, showTradeReceipt } = await import("../app-home/trade-receipt-toast.tsx");

const HOUR = 3_600_000;
const coin = { coinType: LISTED_COIN, symbol: "MANIFEST" };

/** The place beside the link in the message of a buy that was sent, for a viewer whose next turn is `nextAtMs`. */
async function message(t: TestContext, nextAtMs: number | null = null) {
  t.mock.method(globalThis, "fetch", async () => Response.json({ next_at_ms: nextAtMs }));
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const client = createTestQueryClient();
  const dismiss = t.mock.fn();
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    closeThesisWindow();
  });
  const render = (confirmed: boolean, person = "jose") => act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn callsign={person} sessionIdentity={`did:${person}`} getAccessToken={async () => person}>
      <AfterBuy coin={coin} confirmed={confirmed} dismiss={dismiss} />
    </SocialViewerProvider>)));
  await render(false);
  assert.equal(container.textContent, "", "a buy still on its way offers nothing");
  await waitFor(() => client.isFetching() === 0, "the turn");
  await render(true);
  return { container, dismiss, render, read: () => waitFor(() => client.isFetching() === 0, "the turn") };
}

test("nobody has to write: a confirmed buy has one link, and only a press on it opens the window", async (t) => {
  const { container, dismiss } = await message(t);
  assert.equal(container.textContent, "Add thesis");
  assert.equal(thesisWindow.getState().open, false);
  await act(async () => container.querySelector("button")!.click());
  assert.equal(dismiss.mock.callCount(), 1, "the message makes room");
  assert.deepEqual(thesisWindow.getState(), { open: true, coin, Picker: null, viewer: "did:jose" });
});

test("within 6 hours of the last thesis, and for somebody else than the buyer, a buy offers nothing", async (t) => {
  const { container } = await message(t, Date.now() + HOUR);
  assert.equal(container.textContent, "");
  const other = await message(t);
  await other.render(true, "mika");
  await other.read();
  await other.render(true, "mika");
  assert.equal(other.container.textContent, "");
});

test("in Blast mode a buy offers nothing, also not once the mode is off again", async (t) => {
  turnOnBlastMode();
  t.after(turnOffBlastMode);
  const { container, render } = await message(t);
  assert.equal(container.textContent, "");
  turnOffBlastMode();
  await render(true);
  assert.equal(container.textContent, "");
});

test("a turn that came since it was read hours ago is open to a buy that confirms at once", async (t) => {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  client.setQueryData(queryKeys.me.thesisTurn("did:jose"), { next_at_ms: Date.now() - HOUR }, { updatedAt: Date.now() - 6 * HOUR });
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const Buy = ({ sent }: Readonly<{ sent: boolean }>) => {
    const warm = useWarmThesisTurn();
    return sent ? <AfterBuy coin={coin} confirmed dismiss={() => {}} /> : <button onClick={warm}>Buy</button>;
  };
  const render = (sent: boolean) => act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn callsign="jose" sessionIdentity="did:jose" getAccessToken={async () => "jose"}><Buy sent={sent} /></SocialViewerProvider>)));
  await render(false);
  await act(async () => container.querySelector("button")!.click());
  await render(true);
  assert.equal(container.textContent, "Add thesis");
});

test("of the messages of trades only a buy that went through has the link, and the press closes that message", async (t) => {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  client.setQueryData(queryKeys.me.thesisTurn("did:jose"), { next_at_ms: null });
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); closeThesisWindow(); });
  await act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn callsign="jose" sessionIdentity="did:jose" getAccessToken={async () => "jose"}>
      <ToastProvider renderAfterBuy={(props) => <AfterBuy {...props} />}>{null}</ToastProvider>
    </SocialViewerProvider>)));
  const messages = () => [...document.querySelectorAll<HTMLElement>("[data-sonner-toast]")];
  const link = () => messages().flatMap((each) => [...each.querySelectorAll("button")]).find((button) => button.textContent === "Add thesis");
  const digest = (letter: string) => letter.repeat(44);
  await act(async () => {
    showTradeReceipt({ id: "sell", coin, side: "sell", status: "confirmed", digest: digest("s"), amount: "5" });
    showFailedTrade({ id: "failed", coin, digest: digest("f"), message: "Buy failed on Sui." });
    showToast("Bought", { transaction: { digest: digest("n"), status: "confirmed", side: "buy" } });
  });
  await waitFor(() => messages().length === 3, "the three messages");
  assert.equal(link(), undefined);
  await act(async () => showTradeReceipt({ id: "buy", coin, side: "buy", status: "confirmed", digest: digest("b"), paid: "2 SUI" }));
  await waitFor(() => link() !== undefined, "the link on the buy");
  const bought = link()!.closest("[data-sonner-toast]")!;
  assert.match(wordsOf(bought), /Bought\s+MANIFEST/);
  await act(async () => link()!.click());
  assert.deepEqual(thesisWindow.getState(), { open: true, coin, Picker: null, viewer: "did:jose" });
  await waitFor(() => !bought.isConnected, "the message to close");
  assert.equal(messages().length, 3, "the others stay");
});
