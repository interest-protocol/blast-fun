import assert from "node:assert/strict";
import test from "node:test";

import { renderToStaticMarkup } from "react-dom/server";

import { QuickBuy } from "./QuickBuy.tsx";
import { QuickBuyWalletPending } from "./quick-buy-wallet.ts";

/**
 * While the signing wallet loads, only a ⚡ that signs shows the waiting look. A presale join opens
 * its sheet at once, so it keeps its live look and its own label.
 */
test("only a ⚡ that signs waits for the signing wallet", () => {
  const render = (signs: boolean) => renderToStaticMarkup(
    <QuickBuyWalletPending value={{ id: "wallet-wait", text: "Loading your Blast wallet" }}>
      <QuickBuy amount="2" coin="SUI" form="desktop" label="Quick buy 2 SUI of Cat" onClick={() => {}} signs={signs} />
    </QuickBuyWalletPending>,
  );
  const signing = render(true);
  assert.match(signing, /data-unavailable="true"/);
  assert.match(signing, /aria-describedby="wallet-wait"/);
  assert.match(signing, /title="Loading your Blast wallet"/);
  const join = render(false);
  assert.doesNotMatch(join, /data-unavailable|aria-describedby/);
  assert.match(join, /title="Quick buy 2 SUI of Cat"/);
});

/** A desktop ⚡ with a tip drops the browser's title, so only the kit tip shows; without one the title stays. */
test("a desktop ⚡ with a tip has no browser title", () => {
  const tip = { say: "Buy 2 SUI in one tap", hint: "Shift-click to set the amount" };
  const tipped = renderToStaticMarkup(<QuickBuy amount="2" coin="SUI" form="desktop" label="Quick buy 2 SUI of Cat" onClick={() => {}} tip={tip} />);
  assert.doesNotMatch(tipped, /title=/);
  assert.match(tipped, /aria-label="Quick buy 2 SUI of Cat"/);
  const phone = renderToStaticMarkup(<QuickBuy amount="2" coin="SUI" form="phone" label="Quick buy 2 SUI of Cat" onClick={() => {}} tip={tip} />);
  assert.match(phone, /title="Quick buy 2 SUI of Cat"/);
});

test("the phone grid card's own ⚡ waits only when it signs", async () => {
  const { PhoneCoinCard } = await import("../blocks/home/phone/PhoneCoinCard.tsx");
  const { BOARD_NEW } = await import("../blocks/home/phone/example-phone-coins.ts");
  const coin = BOARD_NEW[0]!;
  const render = (signs: boolean) => renderToStaticMarkup(
    <QuickBuyWalletPending value={{ id: "wallet-wait", text: "Loading your Blast wallet" }}>
      <PhoneCoinCard coin={coin} onQuickBuy={() => {}} quickBuy={{ amount: "2", coin: "SUI", enough: true, signs }} />
    </QuickBuyWalletPending>,
  );
  assert.match(render(true), /aria-describedby="wallet-wait"/);
  const join = render(false);
  assert.doesNotMatch(join, /data-unavailable|aria-describedby/);
  assert.doesNotMatch(join, /Loading your Blast wallet/);
});
