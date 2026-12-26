import assert from "node:assert/strict";
import test, { mock } from "node:test";

import { installTestDom, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { watchEarlyBuy } from "./early-quick-buy.ts";

const { document } = installTestDom();
const { act, lazy, Suspense } = await import("react");
const { hydrateRoot } = await import("react-dom/client");
const { renderToString } = await import("react-dom/server");
const { QuickBuy } = await import("./QuickBuy.tsx");

let answers = 0;
let pressedAt = 0;
watchEarlyBuy((at) => { answers += 1; pressedAt = at; });

/** Presses, then lets the check that follows every press run. */
async function press(...presses: Element[]) {
  answers = 0;
  mock.timers.enable({ apis: ["setTimeout"] });
  await act(async () => {
    for (const element of presses) element.dispatchEvent(testEvent("click", { detail: 1 }));
    mock.timers.tick(1);
  });
  mock.timers.reset();
  return answers;
}

function paint(html: string) {
  const host = document.body.appendChild(document.createElement("div"));
  host.innerHTML = html;
  return host;
}

test("a Buy answers a press the page could not take yet, and only that one", async () => {
  let buys = 0;
  for (const form of ["desktop", "phone", "phone-card", "phone-post"] as const) {
    const buy = (state: Readonly<{ busy?: boolean; disabled?: boolean }> = {}) =>
      <QuickBuy amount="2" coin="SUI" form={form} label="Quick buy 2 SUI of Paper Moon" onClick={() => { buys += 1; }} signs {...state} />;
    buys = 0;
    const host = paint(renderToString(buy()));
    const button = host.querySelector("button")!;
    assert.equal(await press(button.querySelector("span")!), 1, `${form}: the server's button is answered`);
    assert.equal(buys, 0, `${form}: and the press is not kept`);

    const root = await act(async () => hydrateRoot(host, buy()));
    assert.equal(buys, 0, `${form}: nothing buys when the page starts`);
    assert.equal(await press(button, button), 0, `${form}: the running button speaks for itself`);
    assert.equal(buys, 2, `${form}: and takes every press`);

    await act(async () => root.render(buy({ busy: true })));
    assert.equal(await press(button), 0, `${form}: a busy button is running too`);
    await act(async () => root.render(buy({ disabled: true })));
    assert.equal(await press(button), 0, `${form}: and so is a muted one`);
    await act(async () => root.unmount());
    host.remove();
  }
});

test("a list whose code has not come yet still answers, and buys once it runs", async () => {
  let buys = 0;
  const Buy = () => <QuickBuy amount="2" coin="SUI" form="desktop" label="Quick buy 2 SUI of Paper Moon" onClick={() => { buys += 1; }} signs />;
  const code = Promise.withResolvers<{ default: typeof Buy }>();
  const LateBuy = lazy(() => code.promise);
  const host = paint(renderToString(<Suspense><Buy /></Suspense>));
  const root = await act(async () => hydrateRoot(host, <Suspense><LateBuy /></Suspense>));
  const button = host.querySelector("button")!;
  assert.equal(await press(button), 1);
  await act(async () => code.resolve({ default: Buy }));
  assert.equal(buys, 0, "the early press never buys late");
  assert.equal(await press(button), 0);
  assert.equal(buys, 1);
  await act(async () => root.unmount());
  host.remove();
});

test("the same Buy stands twice, one of them running: only the press on the other one is answered", async () => {
  let buys = 0;
  const buy = <QuickBuy amount="2" coin="SUI" form="desktop" label="Quick buy 2 SUI of Paper Moon" onClick={() => { buys += 1; }} signs />;
  const [server, running] = [paint(renderToString(buy)), paint(renderToString(buy))];
  const root = await act(async () => hydrateRoot(running, buy));
  assert.equal(await press(server.querySelector("button")!), 1, "the server's button is not taken for its copy");
  assert.equal(buys, 0);
  assert.equal(await press(running.querySelector("button")!), 0);
  assert.equal(buys, 1);
  assert.equal(await press(running.querySelector("button")!, server.querySelector("button")!), 1, "one press after the other");
  assert.equal(buys, 2);
  await act(async () => root.unmount());
  server.remove();
  running.remove();
});

test("the words for an early press come when the page can show them, and never late", async (t) => {
  const { toast } = await import("sonner");
  const { ToastProvider } = await import("../Toasts.tsx");
  const { answerEarlyBuy } = await import("./quick-buy-wallet.ts");
  const server = paint(renderToString(<QuickBuy amount="2" coin="SUI" form="desktop" label="Quick buy 2 SUI of Paper Moon" onClick={() => {}} signs />));
  await press(server.querySelector("button")!);
  // The test's events keep a time of their own.
  let sincePress = 1_900;
  t.mock.method(performance, "now", () => pressedAt + sincePress);
  const early = answerEarlyBuy(pressedAt);
  await act(async () => {});
  assert.equal(toast.getToasts().length, 0, "nothing waits for a page that has not started");
  const host = document.body.appendChild(document.createElement("div"));
  const root = await act(async () => hydrateRoot(host, <ToastProvider>Home</ToastProvider>, { onRecoverableError: () => {} }));
  t.after(async () => { toast.dismiss(); await act(async () => root.unmount()); host.remove(); server.remove(); });
  await act(async () => early);
  await waitFor(() => document.body.textContent!.includes("Loading your account. Try again in a moment."), "the words for the early press");
  toast.dismiss();
  sincePress = 2_000;
  await act(async () => answerEarlyBuy(pressedAt));
  assert.equal(toast.getToasts().length, 0, "two seconds on, the page may be ready");
});
