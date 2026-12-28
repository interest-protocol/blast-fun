import assert from "node:assert/strict";
import test from "node:test";

import { renderToStaticMarkup } from "react-dom/server";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { QuickBuy } from "./QuickBuy.tsx";
import { QuickBuyGuest, QuickBuyWalletPending } from "./quick-buy-wallet.ts";

/**
 * While the signing wallet loads, only a ⚡ that signs shows the waiting look. A presale join opens
 * its sheet at once, so it keeps its live look and its own label.
 */
test("only a ⚡ that signs waits for the signing wallet", () => {
  const render = (signs: boolean) => renderToStaticMarkup(
    <QuickBuyWalletPending value={{ id: "wallet-wait", text: "Loading your Blast wallet" }}>
      <QuickBuy amount="2" coin="SUI" form="phone" label="Quick buy 2 SUI of Cat" onClick={() => {}} signs={signs} />
    </QuickBuyWalletPending>,
  );
  // The phone shows the words as the title; a desktop ⚡ says them in its styled tip instead.
  const signing = render(true);
  assert.match(signing, /data-unavailable="true"/);
  assert.match(signing, /data-wallet-pending="true"/);
  assert.match(signing, /aria-describedby="wallet-wait"/);
  assert.match(signing, /title="Loading your Blast wallet\. Quick buy 2 SUI of Cat"/);
  assert.doesNotMatch(signing, /data-cursor/, "the plain hand until the wallet is known");
  const join = render(false);
  assert.doesNotMatch(join, /data-unavailable|aria-describedby|data-cursor/);
  assert.match(join, /title="Quick buy 2 SUI of Cat"/);
  assert.match(renderToStaticMarkup(<QuickBuy amount="2" coin="SUI" form="desktop" label="Quick buy 2 SUI of Cat" signs />), /data-cursor="buy"/);
  for (const cannot of [{ busy: true }, { disabled: true }]) {
    assert.doesNotMatch(renderToStaticMarkup(<QuickBuy amount="2" coin="SUI" form="desktop" label="Quick buy 2 SUI of Cat" signs {...cannot} />), /data-cursor/, JSON.stringify(cannot));
  }
});

/** A desktop ⚡ drops the browser's title, so only the kit tip shows; the phone, with no hover, keeps it. */
test("a desktop ⚡ with a tip has no browser title", () => {
  const tip = { say: "Buy 2 SUI in one tap", hint: "Shift-click to set the amount" };
  const tipped = renderToStaticMarkup(<QuickBuy amount="2" coin="SUI" form="desktop" label="Quick buy 2 SUI of Cat" onClick={() => {}} tip={tip} />);
  assert.doesNotMatch(tipped, /title=|data-wallet-pending/);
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

/*
 * The tip is for the eyes only, so its Shift line reaches a screen reader as the ⚡'s description.
 * A desktop ⚡ with no tip words (the drawer with trading off or no amount) still gets the styled
 * tip, saying its label, never the browser's title.
 */
test("a desktop ⚡ describes its Shift line and never falls back to the browser title", async () => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(
    <>
      <QuickBuy amount="2" coin="SUI" form="desktop" label="Quick buy 2 SUI of Cat" onClick={() => {}}
        tip={{ say: "Buy 2 SUI in one tap", hint: "Shift-click to set the amount" }} />
      <QuickBuy disabled form="desktop" label="Buy Cat" />
    </>,
  ));
  const [shift, plain] = [...host.querySelectorAll("button")];
  const described = document.getElementById(shift!.getAttribute("aria-describedby") ?? "");
  assert.equal(described?.textContent, "Shift-click to set the amount");
  assert.equal(plain!.hasAttribute("aria-describedby"), false);
  assert.equal(plain!.hasAttribute("title"), false);
  assert.equal(plain!.hasAttribute("data-base-ui-tooltip-trigger"), true, "the drawer's ⚡ shows the styled tip");
  await act(async () => root.unmount());
  host.remove();
});

test("a buy on its way keeps the name it was sent with, whatever the preset is changed to", async () => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const name = async (amount: string, busy: boolean) => {
    await act(async () => root.render(<QuickBuy amount={amount} busy={busy} coin="SUI" form="phone" label={`Quick buy ${amount} SUI of Cat`} signs />));
    return host.querySelector("button")!.getAttribute("aria-label");
  };
  assert.equal(await name("2", false), "Quick buy 2 SUI of Cat");
  assert.equal(await name("2", true), "Quick buy 2 SUI of Cat");
  assert.equal(await name("50", true), "Quick buy 2 SUI of Cat");
  assert.equal(await name("50", false), "Quick buy 50 SUI of Cat");
  await act(async () => root.unmount());
  host.remove();
});

/** What a press does other than its label says is spoken too: the tip is for the eyes only. */
test("a desktop ⚡ says what stands in a buy's place: one on its way, or a guest's sign-in", () => {
  const said = (guest: boolean, props: Partial<Parameters<typeof QuickBuy>[0]> = {}) => renderToStaticMarkup(<QuickBuyGuest value={guest}>
    <QuickBuy amount="2" coin="SUI" form="desktop" label="Quick buy 2 SUI of Cat" signs tip={{ say: "Buy 2 SUI in one tap", hint: "Shift-click to set the amount" }} {...props} />
  </QuickBuyGuest>).match(/<span hidden="" id="[^"]+">([^<]+)/)?.[1];
  assert.equal(said(false), "Shift-click to set the amount");
  assert.equal(said(false, { busy: true }), "Buying…");
  const phone = renderToStaticMarkup(<QuickBuy amount="5" busy coin="SUI" form="phone" label="Quick buy 5 SUI of Cat" signs />);
  assert.match(phone, /title="Buying…"/, "the preset can change while a buy is on its way");
  assert.equal(said(true), "Sign in to buy");
  assert.equal(said(true, { presale: true, signs: false }), "Sign in to join");
});

test("every Buy writes a short amount and the coin's mark, and still says the exact buy", () => {
  for (const form of ["desktop", "phone", "phone-post", "phone-card"] as const) {
    for (const [amount, words] of [["0.01", "Buy with"], ["25", "Buy 25"], ["123456789.123456", "Buy 123M"]] as const) {
      const label = `Quick buy ${amount} USDC of Cat`;
      const html = renderToStaticMarkup(<QuickBuy amount={amount} coin="USDC" form={form} label={label} />);
      assert.equal(html.replace(/<[^>]+>/g, "").trim(), words, `${form} ${amount}`);
      assert.match(html, /<img alt=""[^>]*src="\/blast-ui\/coins\/usdc\.svg"/);
      assert.ok(html.includes(`aria-label="${label}"`));
    }
  }
  // When another coin pays, "Buy with" the preset's coin would be false.
  const routed = renderToStaticMarkup(<QuickBuy amount="0.01" coin="SUI" form="phone" label="Quick buy 0.01 SUI of Cat, paid with another coin." routed />);
  assert.equal(routed.replace(/<[^>]+>/g, "").trim(), "Buy");
  assert.doesNotMatch(routed, /<img/);
  const unset = renderToStaticMarkup(<QuickBuy amount="" coin="SUI" disabled form="desktop" label="Quick buy: set an amount first" />);
  assert.equal(unset.replace(/<[^>]+>/g, ""), "Buy");
  assert.doesNotMatch(unset, /<img/);
});

test("a presale says Join, with no amount and no bolt: the press opens its form", () => {
  for (const form of ["desktop", "phone", "phone-card"] as const) {
    const html = renderToStaticMarkup(
      <QuickBuyWalletPending value={{ id: "wallet-wait", text: "Loading your Blast wallet" }}>
        <QuickBuy form={form} amount="10" coin="SUI" label="Join the Kelp presale with 10 SUI" presale />
      </QuickBuyWalletPending>,
    );
    assert.match(html, /aria-label="Join the Kelp presale with 10 SUI"/);
    assert.doesNotMatch(html, /data-wallet-pending|data-unavailable|>Put /);
    const text = html.replace(/<[^>]+>/g, "");
    assert.equal(text.trim(), "Join");
    assert.match(html, /aria-haspopup="dialog"/);
    assert.doesNotMatch(html, /<img/);
  }
});
