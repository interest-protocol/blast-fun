import assert from "node:assert/strict";
import test from "node:test";

import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { listedType } from "../../../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";

import { installTestDom } from "../../../../../../test/fixtures/social/test-dom.ts";
import { RouteFeedback, useOpeningCoin } from "../../../RouteFeedback.tsx";
import { PhoneTicker, type PhoneTickerBuy, type PhoneTickerProps } from "./PhoneTicker.tsx";

const { document } = installTestDom();

const named = (id: string, name: string): PhoneTickerBuy => ({
  id, who: { name, avatar: null }, verb: "bought", amount: 12, pay: "SUI", big: false,
  coin: { symbol: "ORBIT", name: "Orbit", href: "/coin/orbit", logo: null },
});

test("only a pending market uses the skeleton and a live trade takes priority", () => {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(<PhoneTicker pending buy={null} />);
  assert.equal(host.textContent, "");
  assert.equal(host.querySelectorAll(".tk-hit > span").length, 4);
  host.innerHTML = renderToStaticMarkup(<PhoneTicker buy={null} />);
  assert.equal(host.querySelectorAll(".tk-hit > span").length, 0);
  host.innerHTML = renderToStaticMarkup(<PhoneTicker pending buy={named("1", "maya")} />);
  assert.ok(host.querySelector('a[aria-label^="maya bought"]'));
});

test("trades and the Top 10 use the hosted mark only for the matching coin type", () => {
  const logo = "https://example.test/issuer.png";
  for (const [key, expected] of [[listedType("BROOK"), "/blast-ui/coins/wal.webp"], ["0x1::brook::BROOK", logo]] as const) {
    const coin = { symbol: "BROOK", name: "Brook", href: "/coin/brook", logo, toneKey: key };
    const trade = renderToStaticMarkup(<PhoneTicker buy={{ ...named("1", "maya"), coin }} />);
    const topTen = renderToStaticMarkup(<PhoneTicker buy={null} leaders={[{ ...coin, key, rank: 1, change: null }]} />);
    for (const html of [trade, topTen]) assert.ok(html.includes(`src="${expected}"`));
  }
});

test("a name never survives the roll-out when the trader switches names off", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const show = async (buy: PhoneTickerBuy, names: unknown) => {
    await act(async () => { root.render(<PhoneTicker buy={buy} nowMs={Date.now()} pinnedFor={names} />); });
  };
  try {
    const on = { naming: true };
    await show(named("1", "maya"), on);
    assert.match(host.textContent ?? "", /maya/, "the named fill is on the pill to begin with");

    // Names off, and a newer fill takes the slot in the same breath. The outgoing line is the old
    // named one, and it used to fade out over about 0.22 s still wearing the callsign.
    await show(named("2", "0x12…3456"), { naming: false });
    assert.doesNotMatch(host.textContent ?? "", /maya/, "the callsign is gone from the whole pill, roll-out included");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test("the phone ticker shows a gain even on a sell and removes it when the public result disappears", async (t) => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); });
  const sell = { ...named("1", "maya"), verb: "sold" } as const;
  const sellReturn = { costAtoms: "4", proceedsAtoms: "12" };
  await act(async () => root.render(<PhoneTicker buy={{ ...sell, sellReturn }} />));
  assert.match(host.querySelector('[data-result="gain"]')?.textContent ?? "", /3×/);
  assert.match(host.querySelector("a")?.getAttribute("aria-description") ?? "", /return on tokens sold 3×/i);
  await act(async () => root.render(<PhoneTicker buy={sell} />));
  assert.equal(host.querySelector("[data-result]"), null);
});

test("a press on the strip hands its coin to the page's frame, from a trade and from the Top 10", async () => {
  const coin = { symbol: "ORBIT", name: "Orbit", href: "/coin/orbit", logo: null };
  // Node resolves Link's Pages entry, so it asks this router.
  const router = {
    basePath: "", route: "/", pathname: "/", query: {}, asPath: "/", isFallback: false, isReady: true, isPreview: false, isLocaleDomain: false,
    push: async () => true, replace: async () => true, prefetch: async () => {},
    reload() {}, back() {}, forward() {}, beforePopState() {}, events: { on() {}, off() {}, emit() {} },
  };
  const Frame = () => <output>{useOpeningCoin()?.name}</output>;
  const strips: PhoneTickerProps[] = [
    { buy: { ...named("1", "maya"), coin } },
    { buy: null, leaders: [{ ...coin, key: "orbit", rank: 1, change: null, opening: coin }] },
  ];
  for (const strip of strips) {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<RouterContext value={router}><PathnameContext value="/"><RouteFeedback><PhoneTicker {...strip} /><Frame /></RouteFeedback></PathnameContext></RouterContext>));
    await act(async () => host.querySelector<HTMLAnchorElement>('a[href="/coin/orbit"]')!.click());
    assert.equal(host.querySelector("output")!.textContent, "Orbit");
    await act(async () => root.unmount());
    host.remove();
  }
});

/** The line's own classes: `tk g-a` flashes, `tk` stands. */
test("a trade from before the page opened stands on the line with its dollars and its age, and only a new one rolls in", async (t) => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); });
  const NOW = 10 * 60_000;
  const show = (buy: PhoneTickerBuy | null, fresh: boolean) => act(async () => root.render(<PhoneTicker buy={buy} fresh={fresh} nowMs={NOW} />));
  const trade: PhoneTickerBuy = { ...named("board", "A trader"), amount: undefined, pay: undefined };
  const pill = () => host.querySelector(".tk")!;
  await show(null, false);
  await show({ ...trade, worth: "$42", atMs: NOW - 5 * 60_000 }, false);
  assert.doesNotMatch(pill().className, /g-|au-/, "it is no news");
  assert.match(pill().textContent, /\$42.*5m/);
  assert.equal(host.querySelector("a")!.getAttribute("aria-label"), "A trader bought $42 of Orbit, 5m ago. Open ORBIT");
  await show({ ...trade, id: "read", who: { name: "maya", avatar: null }, worth: "$42", atMs: NOW - 5 * 60_000 }, false);
  assert.doesNotMatch(pill().className, /g-|au-/, "the server only named its trader");
  assert.equal(host.querySelector(".tk-out"), null);

  await show({ ...named("live", "nova"), worth: "$30", atMs: NOW }, true);
  assert.match(pill().className, /g-/);
  assert.match(pill().textContent, /nova.*\$30/);
  assert.match(host.querySelector("a")!.getAttribute("aria-label")!, /^nova bought \$30 \(12 SUI\) of Orbit/, "its description keeps the exact quote");
});
