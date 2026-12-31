import assert from "node:assert/strict";
import test from "node:test";
import { exactDecimal } from "@blast/core/web/exact-amount.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { setShellPref } = await import("#web/components/blast-ui/use-shell-prefs.ts");
const { SocialAccountContext } = await import("#web/components/social/use-social-account.ts");
const { TradeColumns } = await import("./trade-columns.ts");
const { TradeRow } = await import("./TradeRow.tsx");
const { tradeDid } = await import("./trade-did.ts");
const { WalletAddress } = await import("./WalletAddress.tsx");

const mine = "0x" + "a".repeat(64), theirs = "0x" + "b".repeat(64);
const trade = {
  side: "sell", value: "$1.2K", usd: "1200", at: "$18K", did: { word: "Sold half", tells: true, note: "holds $900", noteTells: true }, coins: { atoms: "2500000", decimals: 2, symbol: "PICO" },
  paid: { atoms: "1200000000", decimals: 6, symbol: "USDC" }, profile: null, timestampMs: 0, digest: null, explorer: null, entering: false, leaving: false, big: true,
  tags: ["whale"], tagged: "Whale. Trade of $12,401 · whale size $10,000",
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
  for (const amount of ["1.2K", "25K", "900", "25,000", "1,200", "Big trade", "Sold half", "12,401"]) {
    assert.equal(own!.outerHTML.includes(amount), false, amount);
    assert.equal(other!.outerHTML.includes(amount), true, amount);
  }
  assert.equal(own!.title, "Sold PICO, amount hidden");
});

// Fails if what earned a label says the size of a trade the viewer hides.
test("a label beside the viewer's own wallet says what it means, not what they traded", async t => {
  const list = dom.document.createElement("div"), root = createRoot(list);
  list.dataset.blastUi = "";
  dom.document.body.append(list);
  t.after(async () => { await act(async () => { root.unmount(); setShellPref("amountsHidden", false); }); list.remove(); });
  const row = (actor: string) => ({ kind: "venue_buy", actor, labels: ["whale"], labelReasons: { whale: [{ rule: "trade_usd", value: "12401", cutoff: "10000" }] } }) as never;
  await act(async () => {
    root.render(<SocialAccountContext value={{ account: { callsign: "me", wallets: [{ address: mine }] } } as never}>
      {[mine, theirs].map(wallet => <p key={wallet}><WalletAddress address={wallet} row={row(wallet)} label="wallet" /></p>)}
    </SocialAccountContext>);
  });
  await act(async () => setShellPref("amountsHidden", true));
  const [own, other] = [...list.querySelectorAll("p")].map(line => line.innerHTML);
  assert.match(own!, /Whale\. /);
  assert.doesNotMatch(own!, /12,401/);
  assert.match(other!, /12,401/);
});

// Fails if what somebody made, who keeps their portfolio to themselves, stands beside their name.
test("a name that keeps its portfolio to itself is not said to have made anything", async t => {
  const list = dom.document.createElement("ol"), root = createRoot(list);
  dom.document.body.append(list);
  t.after(async () => { await act(async () => root.unmount()); list.remove(); });
  const fill = { usd: exactDecimal("100"), coins: exactDecimal("50") };
  const dids = [tradeDid({ action: "sell_all", soldBps: null, held: null, gainUsd: "60" }, fill), tradeDid(null, fill, { costAtoms: "100", proceedsAtoms: "300" }), tradeDid(null, fill, { costAtoms: "100", proceedsAtoms: "100" })];
  await act(async () => root.render(<TradeColumns value={{ did: true, trader: true, symbol: "PICO", worth: "MC" }}>
    {[false, true].flatMap(sharesPortfolio => dids.map(did => <TradeRow key={`${sharesPortfolio}${did!.word}`} {...trade} did={did} position={`${sharesPortfolio}${did!.word}`} wallet={theirs} profile={{ callsign: "nova", avatarUrl: null, sharesPortfolio }} />))}
  </TradeColumns>));
  const rows = [...list.querySelectorAll("li")].map(row => row.textContent!), told = /Sold all|\+\$60|gain|3×|at cost/;
  assert.deepEqual(rows.map(row => told.test(row)), [false, false, false, true, true, true]);
});

test("a name that keeps its portfolio to itself is not said to hold anything, and the trade still shows", async t => {
  const list = dom.document.createElement("ol"), root = createRoot(list);
  dom.document.body.append(list);
  t.after(async () => { await act(async () => root.unmount()); list.remove(); });
  const named = (sharesPortfolio: boolean) => ({ callsign: "nova", avatarUrl: null, sharesPortfolio });
  await act(async () => root.render(<TradeColumns value={{ did: true, trader: true, symbol: "PICO", worth: "MC" }}>
    <TradeRow {...trade} position="1" wallet={theirs} profile={named(false)} /><TradeRow {...trade} position="2" wallet={theirs} profile={named(true)} />
  </TradeColumns>));
  const [kept, open] = [...list.querySelectorAll("li")].map(row => row.textContent!);
  assert.match(kept!, /nova.*\$1\.2K/);
  assert.doesNotMatch(kept!, /Sold half|holds/);
  assert.match(open!, /Sold half holds \$900/);
});
