import assert from "node:assert/strict";
import test from "node:test";

import { act } from "react";
import { createRoot } from "react-dom/client";

import { installTestDom } from "../../../../../../test/fixtures/social/test-dom.ts";
import { PhoneTicker, type PhoneTickerBuy } from "./PhoneTicker.tsx";

const { document } = installTestDom();

const named = (id: string, name: string): PhoneTickerBuy => ({
  id, who: { name, avatar: null }, verb: "bought", amount: 12, pay: "SUI", big: false,
  coin: { symbol: "ORBIT", name: "Orbit", href: "/coin/orbit", logo: null },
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
