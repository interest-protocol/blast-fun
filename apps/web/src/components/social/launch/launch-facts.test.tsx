import assert from "node:assert/strict";
import test from "node:test";

import { renderToStaticMarkup } from "react-dom/server";

import { launchBalanceFacts } from "./launch-facts.tsx";
import type { LaunchPayment } from "./launch-payment.ts";

const WAITING = /aria-hidden="true"[^>]*>000\.0/;
const reading: LaunchPayment = {
  costs: null, available: null, other: null, short: null, refusal: null, refusalWhy: null, failed: undefined, loading: true, eligible: false,
  busy: false, finish: false, restoring: false, wrongWallet: false, routed: null, routeRetry: null, quoting: false,
};
const available = (change: Partial<LaunchPayment> = {}, hidden = false) => {
  const fact = launchBalanceFacts({ ...reading, ...change }, hidden).find(({ label }) => label === "Available");
  return renderToStaticMarkup(<>{fact?.value}</>);
};

test("the balance keeps its place while the wallet is read, and shows a dash only when there is no figure", () => {
  assert.match(available(), WAITING);
  assert.match(available({ available: 140_100_000_000n }), /140\.1/);
  assert.doesNotMatch(available({ available: 140_100_000_000n }), WAITING);
  assert.equal(available({ loading: false }), "—");
  assert.equal(available({}, true), "Hidden");
});
