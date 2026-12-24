import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { setShellPref } = await import("#web/components/blast-ui/use-shell-prefs.ts");
const { CurveTradeFill } = await import("./CurveTradeFill.tsx");

const curve = { symbol: "NOVA", decimals: 6, launch: { memeType: "0xc01::nova::NOVA" }, quote: { symbol: "USDC", decimals: 6 } } as unknown as Parameters<typeof CurveTradeFill>[0]["curve"];
const bought = { kind: "Bought", quoteIn: 50_000_000n, quoteRefund: 0n, memeOutNet: 120_000_000n } as const;
const paid = { atoms: 25_000_000_000n, decimals: 9, symbol: "SUI", landedAtoms: 50_000_000n };

test("hidden amounts leave no figure in what a curve trade filled, paid from another coin too", async (t) => {
  const page = document.body.appendChild(document.createElement("div"));
  page.setAttribute("data-blast-ui", "");
  const root = createRoot(page);
  t.after(() => act(async () => root.unmount()));
  for (const [name, trade, shown] of [["direct", bought, /120.*50/], ["routed", { ...bought, paid }, /120.*25.SUI/]] as const) {
    await act(async () => root.render(<CurveTradeFill curve={curve} trade={trade} />));
    assert.match(page.textContent, shown, name);
    await act(async () => setShellPref("amountsHidden", true));
    assert.match(page.textContent, /^Bought ••••.NOVA/, name);
    assert.doesNotMatch(page.textContent, /\d/, name);
    await act(async () => setShellPref("amountsHidden", false));
  }
});
