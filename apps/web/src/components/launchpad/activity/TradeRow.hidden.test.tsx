import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { setShellPref } = await import("#web/components/blast-ui/use-shell-prefs.ts");
const { SocialAccountContext } = await import("#web/components/social/use-social-account.ts");
const { TradeColumns } = await import("./trade-columns.ts");
const { TradeRow } = await import("./TradeRow.tsx");

const mine = "0x" + "a".repeat(64), theirs = "0x" + "b".repeat(64);
const trade = {
  side: "sell", value: "$1.2K", usd: "1200", at: "$18K", did: { word: "Sold half", note: "holds $900" }, coins: { atoms: "2500000", decimals: 2, symbol: "PICO" },
  paid: { atoms: "1200000000", decimals: 6, symbol: "USDC" }, profile: null, timestampMs: 0, digest: null, explorer: null, entering: false, leaving: false, big: true,
} as const;

test("a viewer who hides their balances hides their own trades' amounts, and nobody else's", async t => {
  const list = dom.document.createElement("ol"), root = createRoot(list);
  list.dataset.blastUi = "";
  dom.document.body.append(list);
  t.after(async () => { await act(async () => { root.unmount(); setShellPref("amountsHidden", false); }); list.remove(); });
  await act(async () => {
    root.render(<SocialAccountContext value={{ account: { callsign: "me", wallets: [{ address: mine }] } } as never}>
      <TradeColumns value={{ did: true, trader: true, symbol: "PICO", worth: "MC" }}>
        <TradeRow {...trade} position="1" wallet={mine} /><TradeRow {...trade} position="2" wallet={theirs} />
      </TradeColumns>
    </SocialAccountContext>);
  });
  await act(async () => setShellPref("amountsHidden", true));
  const [own, other] = list.querySelectorAll("li");
  for (const amount of ["1.2K", "25K", "900", "25,000", "1,200", "Big trade"]) {
    assert.equal(own!.outerHTML.includes(amount), false, amount);
    assert.equal(other!.outerHTML.includes(amount), true, amount);
  }
  assert.match(own!.textContent!, /Sold half/);
  assert.equal(own!.title, "Sold PICO, amount hidden");
});
