import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, pressDuring } from "../../../../../test/fixtures/social/test-dom.ts";
import type { BoostForm as Boost } from "./BoostForm.tsx";
import type { CoinNameForm as Name } from "./CoinNameForm.tsx";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { BoostForm } = await import("./BoostForm.tsx");
const { CoinNameForm } = await import("./CoinNameForm.tsx");

const price = { amount: "25", unit: { id: "sui", symbol: "SUI" } };
const coin = { key: "0x4::x69::X69", symbol: "X69", iconUrl: null };
const other = { ...coin, key: "0x5::x69::X69" };
const dearer = { price: { ...price, amount: "250" } };
const shared = { coin, price, signedIn: true, payer: "0xa", step: "", press: "pay", block: null, error: "" } as const;
const boost: Parameters<typeof Boost>[0] = { ...shared, hours: 24, places: "#2 to #5", until: null, note: "", onPay() {} };
const name: Parameters<typeof Name>[0] = { ...shared, name: "moon", days: 365, problem: null, availability: "available", onName() {}, onPay() {} };

test("Pay pays nothing for another price, coin, time or name than the one it was pressed on", async (t) => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); });
  let paid = 0;
  const onPay = () => { paid += 1; };
  const pay = () => [...host.querySelectorAll("button")].find((one) => one.textContent.startsWith("Pay"))!;
  // A Pay that just came on ignores a press for half a second.
  let now = 0;
  t.mock.method(performance, "now", () => (now += 1_000));
  for (const change of [dearer, { coin: other }, { hours: 12 }, { until: "Sat 14:00" }, { payer: "0xb" }]) {
    await act(async () => root.render(<BoostForm {...boost} onPay={onPay} />));
    await pressDuring(pay(), () => act(async () => root.render(<BoostForm {...boost} {...change} onPay={onPay} />)));
    assert.equal(paid, 0, JSON.stringify(change));
  }
  for (const change of [dearer, { coin: other }, { days: 30 }, { name: "mars" }, { payer: "0xb" }]) {
    await act(async () => root.render(<CoinNameForm {...name} onPay={onPay} />));
    await pressDuring(pay(), () => act(async () => root.render(<CoinNameForm {...name} {...change} onPay={onPay} />)));
    assert.equal(paid, 0, JSON.stringify(change));
  }
  await act(async () => root.render(<CoinNameForm {...name} onPay={onPay} />));
  await pressDuring(pay(), async () => undefined);
  assert.equal(paid, 1);
});
