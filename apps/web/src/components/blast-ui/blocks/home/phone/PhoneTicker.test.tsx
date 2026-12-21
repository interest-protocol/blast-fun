import assert from "node:assert/strict";
import test from "node:test";

import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { CREATE_WAL_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";

import { installTestDom } from "../../../../../../test/fixtures/social/test-dom.ts";
import { PhoneTicker, type PhoneTickerBuy } from "./PhoneTicker.tsx";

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

test("trades and movers use the hosted WAL mark only for the matching coin type", () => {
  const logo = "https://example.test/issuer.png";
  for (const [key, expected] of [[CREATE_WAL_QUOTE_TYPE, "/blast-ui/coins/wal.webp"], ["0x1::wal::WAL", logo]] as const) {
    const coin = { symbol: "WAL", name: "Walrus", href: "/coin/wal", logo, toneKey: key };
    const trade = renderToStaticMarkup(<PhoneTicker buy={{ ...named("1", "maya"), coin }} />);
    const movers = renderToStaticMarkup(<PhoneTicker buy={null} movers={[{ ...coin, key, change: null }]} />);
    for (const html of [trade, movers]) assert.ok(html.includes(`src="${expected}"`));
  }
});

test("a name never survives the roll-out when the trader switches names off", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const show = async (buy: PhoneTickerBuy, names: unknown) => {
    await act(async () => { root.render(<PhoneTicker buy={buy} nowMs={Date.now()} names={names} />); });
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
