import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { BLAST_DEPLOYMENTS } from "@interest-protocol/blast-sdk/deployments";
import { installTestDom, recordAnimations } from "../../../../test/fixtures/social/test-dom.ts";
import { ALON_ID, ALON_READ } from "../../../../test/fixtures/social/commit/alon.ts";
import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import { CurveTradeSetupContext } from "#web/components/launchpad/trade/curve-trade-context.ts";

const dom = installTestDom();
const motion = recordAnimations();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { useCommitHost } = await import("./CommitHost");
const { SwapHost } = await import("../app-home/swap/SwapHost");
const { swapWindow } = await import("../app-home/swap/swap-window");
await swapWindow.load();

const router = { bfcacheId: "test", push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {}, hmrRefresh() {} };

function Presale() {
  const { node, overlays } = useCommitHost({ presaleDeployed: true });
  return <><ButtonBase onClick={() => overlays.openCommitTo?.(ALON_ID, null)}>Open</ButtonBase>{node}</>;
}

const config = { network: "mainnet" as const, mode: "production" as const, baseUrl: "http://127.0.0.1:1", manifest: BLAST_DEPLOYMENTS.mainnet! };
const to = { coin_type: `0x${"a".repeat(64)}::moon::MOON`, symbol: "MOON", name: "Moon", decimals: 9, icon_url: null, usd_price: null, presale_id: null, launch_id: ALON_ID };

const blocked = new Set(["./CommitDialog", "./SwapCurve.tsx", "./SwapAggregator.tsx"]);

for (const kind of ["presale", "curve", "swap"]) {
  test(kind + ": a failed dialog download leaves the page open without submitting", async (t) => {
    const hooks = registerHooks({
      resolve(specifier, context, next) {
        if (blocked.has(specifier)) throw new Error("offline");
        return next(specifier, context);
      },
    });
    const writes: string[] = [];
    t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method && init.method !== "GET") writes.push(init.method);
      return String(url).includes(`/presales/${ALON_ID}`) ? Response.json(ALON_READ) : Response.json({}, { status: 503 });
    });
    const client = createTestQueryClient();
    const container = dom.document.createElement("div");
    container.setAttribute("data-blast-ui", "");
    dom.document.body.append(container);
    const root = createRoot(container);
    t.after(async () => { hooks.deregister(); await act(async () => root.unmount()); client.clear(); container.remove(); });
    let closed = false;
    await act(async () => root.render(withQueryClient(client, <AppRouterContext value={router}>
      <p>Home</p>
      {kind === "presale" ? <Presale /> : (
        <CurveTradeSetupContext value={kind === "swap" ? null : { availability: { status: "available", config }, connection: { privyAppId: null, nonce: "" } }}>
          <SwapHost request={{ to, id: 1 }} onClose={() => { closed = true; }} />
        </CurveTradeSetupContext>
      )}
    </AppRouterContext>)));
    if (kind === "presale") await act(async () => container.querySelector("button")!.click());
    await act(async () => motion.finishAll());
    assert.match(container.textContent, /Reload page/);
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
    await act(async () => motion.finishAll());
    assert.ok(kind !== "presale" ? closed : !container.querySelector('[role="dialog"]'));
    assert.equal(container.querySelector("p")?.textContent, "Home");
    assert.deepEqual(writes, []);
  });
}
