import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { installTestDom, recordAnimations } from "../../../../../test/fixtures/social/test-dom.ts";
import { ToastRoute } from "#web/components/blast-ui/Toasts.tsx";
import { CurveTradeSetupContext } from "#web/components/launchpad/trade/curve-trade-context.ts";

const dom = installTestDom();
const motion = recordAnimations();
const { act, useCallback, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { SwapHost } = await import("./SwapHost.tsx");
const { swapWindow } = await import("./swap-window.ts");

const router = { bfcacheId: "test", push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {}, hmrRefresh() {} };

/** The shell's host and Home's, each with its own press, as `useSwap` keeps them. */
function Hosts() {
  const [requests, setRequests] = useState<readonly (number | null)[]>([null, null]);
  const put = (host: 0 | 1, id: number | null) => setRequests((all) => all.map((was, at) => at === host ? id : was));
  const closeShell = useCallback(() => put(0, null), []);
  const closeHome = useCallback(() => put(1, null), []);
  return <>
    <button id="shell" onClick={() => put(0, 1)}>Swap</button><SwapHost request={requests[0] ? { id: requests[0] } : null} onClose={closeShell} />
    <button id="home" onClick={() => put(1, 2)}>Swap</button><SwapHost request={requests[1] ? { id: requests[1] } : null} onClose={closeHome} />
  </>;
}

test("a Swap window that did not download says so, and only the last press opens one", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({}, { status: 503 }));
  const offline = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "./SwapSession.tsx") throw new Error("offline");
      return next(specifier, context);
    },
  });
  const said: string[] = [];
  const client = createTestQueryClient();
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  const root = createRoot(container);
  t.after(async () => { offline.deregister(); await act(async () => root.unmount()); client.clear(); container.remove(); });
  await act(async () => root.render(withQueryClient(client, <AppRouterContext value={router}>
    <ToastRoute show={(title) => { said.push(title); }}>
      <CurveTradeSetupContext value={null}><Hosts /></CurveTradeSetupContext>
    </ToastRoute>
  </AppRouterContext>)));

  const press = (id: string) => container.querySelector<HTMLButtonElement>(`#${id}`)!.click();
  await act(async () => { press("shell"); await swapWindow.load(); });
  assert.deepEqual(said.filter((title) => !title.startsWith("Opening")), ["Swap couldn’t open. Try again."]);
  assert.equal(dom.document.querySelectorAll('[role="dialog"]').length, 0);

  offline.deregister();
  // Both are pressed before the window is here.
  await act(async () => { press("shell"); press("home"); await swapWindow.load(); });
  await act(async () => motion.finishAll());
  assert.equal(dom.document.querySelectorAll('[role="dialog"]').length, 1);
});
