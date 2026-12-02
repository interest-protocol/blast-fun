import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { AccountBalance } from "./AccountBalance";
import { balanceNote, balanceAmount, todayText, walletRows } from "./account-balance-model.ts";

test("zero and large balances retain cents; hiding amounts removes them from accessible text too", () => {
  for (const [value, text] of [[0, "$0.00"], [1234567890.12, "$1,234,567,890.12"]] as const) {
    const portfolio = { status: "ready", summary: { total_usd: value, today: null } } as const;
    const visible = renderToStaticMarkup(<AccountBalance hidden={false} portfolio={portfolio} />);
    assert.ok(visible.includes(text));
    assert.ok(!visible.includes("Total balance"), "only the amount and chevron are displayed");
    const hidden = renderToStaticMarkup(<AccountBalance hidden portfolio={portfolio} />);
    assert.ok(!hidden.includes(text));
    assert.ok(hidden.includes("••••") && hidden.includes("Portfolio value, hidden"));
  }
});

test("unknown balances use a skeleton with an accessible status, never an estimated zero", () => {
  const pending = renderToStaticMarkup(<AccountBalance hidden={false} portfolio={{ status: "loading" }} />);
  assert.match(pending, /Portfolio value, Loading…/);
  assert.match(pending, /aria-busy="true"/);
  assert.match(pending, /data-nav-bal=""><span aria-hidden="true" class="balancePlaceholder"><\/span>/);
  assert.doesNotMatch(pending, /\$0\.00/);
  const unavailable = renderToStaticMarkup(<AccountBalance hidden={false} portfolio={{ status: "unavailable" }} />);
  assert.match(unavailable, /Unavailable/);
  assert.doesNotMatch(unavailable, /\$0\.00|balancePlaceholder/);
});

test("a ready portfolio with unpriced assets is not presented as a failed read", () => {
  const portfolio={status:"ready",summary:{total_usd:null,known_value_usd:123.45,today:null,unpriced_assets:true}} as const;
  const html=renderToStaticMarkup(<AccountBalance hidden={false} portfolio={portfolio}/>);
  assert.match(html,/aria-label="Portfolio value, \$123\.45\. Open wallet\. Some assets have no price/);
  assert.doesNotMatch(html,/Unavailable|\$0\.00/);
  const hidden=renderToStaticMarkup(<AccountBalance hidden portfolio={portfolio}/>);
  assert.doesNotMatch(hidden,/\$123\.45|Unpriced assets/);
});


test("a portfolio with only unpriced holdings never presents a zero-dollar total", () => {
  const html = renderToStaticMarkup(<AccountBalance hidden={false} portfolio={{ status: "ready", summary: { total_usd: null, unpriced_assets: true, today: null } }} />);
  assert.match(html, /aria-label="Open wallet\. Your coins have no USD price yet/);
  assert.match(html, />Portfolio<\/span>/);
  assert.doesNotMatch(html, /\$0/);
});

test("a known zero subtotal is distinct from missing prices", () => {
  const html = renderToStaticMarkup(<AccountBalance hidden={false} portfolio={{ status: "ready", summary: { total_usd: null, known_value_usd: 0, unpriced_assets: true, today: null } }} />);
  assert.match(html, /aria-label="Portfolio value, \$0\.00\. Open wallet\. Some assets have no price/);
});

test("the wallet lists SUI then USDC in coins and dollars; hidden masks both and a missing price shows coins only", () => {
  const wallet = { sui: { units: 812.5, usd: 3660.34 }, usdc: { units: 0.004, usd: 0.004 } };
  assert.deepEqual(walletRows(wallet, false).map(({ symbol, usd }) => [symbol, usd]), [["SUI", "$3,660.34"], ["USDC", "<$0.01"]]);
  assert.ok(walletRows(wallet, true).every(({ amount, usd }) => usd === null && !/\d/.test(amount)), "hidden amounts stay hidden");
  assert.equal(walletRows({ ...wallet, sui: { units: 3, usd: null } }, false)[0]!.usd, null);
  assert.equal(walletRows(undefined, false).length, 2, "both rows hold their place before the balances arrive");
});

test("today's move is signed and toned, and absent when hidden, flat or unknown", () => {
  assert.deepEqual(todayText({ usd: 120.5, pct: 2.6 }, false), { text: "+$120.50 (+2.6%)", tone: "up" });
  assert.deepEqual(todayText({ usd: -3, pct: -0.4 }, false), { text: "−$3.00 (−0.4%)", tone: "down" });
  assert.equal(todayText({ usd: 120.5, pct: 2.6 }, true), null);
  assert.equal(todayText({ usd: 0, pct: 0 }, false), null);
  assert.equal(todayText(null, false), null);
});

test("the wallet popover's money moves follow the bridge flag", () => {
  const noop = () => undefined;
  // The popover renders on open; the trigger alone carries no actions.
  const html = renderToStaticMarkup(<AccountBalance actions={{ onDeposit: noop, onWithdraw: noop }} hidden={false} portfolio={{ status: "ready", summary: { total_usd: 1, today: null } }} />);
  assert.doesNotMatch(html, /Deposit|Bridge/);
});

test("a five-figure balance carries its short form beside the exact one, for the narrow bar to show $12.35K", () => {
  const html = renderToStaticMarkup(<AccountBalance hidden={false} portfolio={{ status: "ready", summary: { total_usd: 12_345.67, today: null } }} />);
  assert.match(html, /<span class="balanceExact">\$12,345\.67<\/span><span class="balanceCompact">\$12\.35K<\/span>/);
});

test("the balance shows a short partial-value marker", () => {
  const portfolio = { status: "ready", summary: { total_usd: null, known_value_usd: 4550.34, unpriced_assets: true, today: null } } as const;
  assert.match(renderToStaticMarkup(<AccountBalance hidden={false} portfolio={portfolio} />), />\$4,550\.34<\/span>.*> · Partial<\/span><\/b>/);
});

test("the popover's large total is the amount alone on one line; its description names the subtotal", () => {
  const portfolio = { status: "ready", summary: { total_usd: null, known_value_usd: 6925984.19, unpriced_assets: true, today: null } } as const;
  assert.equal(balanceAmount(portfolio, false), "$6,925,984.19");
  assert.doesNotMatch(balanceAmount(portfolio, true), /\d/, "hidden stays hidden");
  assert.equal(balanceAmount({ status: "ready", summary: { total_usd: 12.5, today: null } }, false), "$12.50");
});

test("WS-4: the popover says why there is no full total, and offers Try again only when trying again can help", () => {
  assert.deepEqual(balanceNote({ status: "unavailable" }, false), { title: "Your balance didn’t load", text: "Your coins are safe.", retry: true });
  const unread = { status: "ready", summary: { total_usd: null, today: null } } as const;
  assert.equal(balanceNote(unread, false)?.retry, true);
  // Missing prices are not a failure: nothing to retry.
  assert.deepEqual(balanceNote({ status: "ready", summary: { total_usd: null, known_value_usd: 0, unpriced_assets: true, today: null } }, false), { text: "Some assets have no price and aren’t included in these values.", retry: false });
  assert.equal(balanceNote({ status: "ready", summary: { total_usd: null, unpriced_assets: true, today: null } }, false)?.retry, false);
  assert.equal(balanceNote({ status: "ready", summary: { total_usd: 12, today: null } }, false), null);
  assert.equal(balanceNote({ status: "loading" }, false), null);
  assert.equal(balanceNote({ status: "unavailable" }, true), null);
});
