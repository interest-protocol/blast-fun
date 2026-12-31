import type { PriceAlert, PriceAlertPut } from "@blast/core/web/contracts/price-alerts.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";

import { installTestDom } from "#web/test/fixtures/social/test-dom.ts";
import { type AlertChanges, useAlertChanges } from "./use-alert-changes.ts";
import type { PriceAlertCalls } from "./use-price-alerts.ts";

const COIN = "0x1::moon::MOON";
const put = (level: string): PriceAlertPut => ({ coin_type: COIN, unit: "price_usd", direction: "above", level });

test("one change of an alert at a time, and one alert for an amount", async () => {
  const { window } = installTestDom();
  const asked: string[] = [], answers: ((done: boolean) => void)[] = [];
  const ask = (what: string) => new Promise<boolean>((resolve) => { asked.push(what); answers.push(resolve); });
  const calls: PriceAlertCalls = { accountId: "me", save: (id, { level }) => ask(`save ${id} ${level}`), remove: (id) => ask(`remove ${id}`), seen: () => Promise.resolve(true), read: () => {} };
  const alerts = [{ alert_id: "a" }, { alert_id: "b" }] as PriceAlert[];
  let now: AlertChanges | null = null;
  function Page() {
    now = useAlertChanges(calls, alerts);
    return null;
  }
  const place = window.document.body.appendChild(window.document.createElement("div"));
  let root = createRoot(place);
  await act(async () => root.render(<Page />));
  const first = now!;
  await act(async () => {
    void first.remove("a");
    assert.equal(await first.save("a", put("5")), false, "it is being removed");
    void first.save("b", put("7"));
    assert.equal(await first.save("c", put("7.00")), false, "another one goes to that amount");
    void first.save("c", put("8"));
    assert.equal(await first.save("d", put("9")), false, "a second new one waits for the first");
  });
  assert.deepEqual(asked, ["remove a", "save b 7", "save c 8"]);
  await act(async () => root.unmount());
  root = createRoot(place);
  await act(async () => root.render(<Page />));
  assert.ok(["a", "b", "c", "new"].every((id) => now!.busy.has(id)), "a chart that is drawn anew finds them still busy");
  await act(async () => { assert.equal(await now!.save("a", put("6")), false, "still being removed"); });
  await act(async () => { for (const answer of answers) answer(true); });
  assert.equal(now!.busy.size, 0);
  await act(async () => { void now!.save("d", put("7")); });
  assert.equal(asked.at(-1), "save d 7", "free again");
  await act(async () => root.unmount());
});
