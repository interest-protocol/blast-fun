import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ChecksLoading, CoinLoading, TradeLoading } from "./CoinLoading.tsx";

// The shell gives a coin page full-width columns through `:has([data-coin-page])`. A skeleton without the marker
// lays out in the narrow page column, and the page jumps sideways when the screen replaces it (CLS 0.06 on dev).
test("the coin skeleton carries the coin page marker, so the shell keeps one layout while it loads", () => {
  const html = renderToStaticMarkup(<CoinLoading />);
  assert.match(html, /^<div class="[^"]*" data-coin-page=""><div aria-busy="true" aria-label="Opening coin"/);
});

test("the trade ticket and Checks hold their own space while they load, named for assistive technology", () => {
  assert.match(renderToStaticMarkup(<TradeLoading />), /^<div aria-busy="true" aria-label="Loading trading"[^>]*ticket[^>]*><span aria-hidden="true" class="[^"]*direction/);
  const checks = renderToStaticMarkup(<ChecksLoading />);
  assert.match(checks, /^<section class="[^"]*checks[^"]*" data-coin-surface="" aria-labelledby="coin-checks">/);
  assert.match(checks, /<h2 class="riskTitle" id="coin-checks">Risk<\/h2>.*aria-label="Loading checks"/);
});
