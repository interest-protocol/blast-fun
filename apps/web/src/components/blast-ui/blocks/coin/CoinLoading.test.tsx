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

/** On 2026-12-25 the loading price was 12px taller than the page's, so every reload pulled the chart up 10px. */
test("a reload draws the header's figures in the page's own places", () => {
  const html = renderToStaticMarkup(<CoinLoading />);
  const figures = /<div class="headerPrice">(.*?)<div aria-hidden="true" data-chart-skeleton/.exec(html)![1]!;
  assert.match(figures, /^<div class="marketPrice" aria-hidden="true"><div class="quote"><div class="quoteLead"><span class="quoteLabel" data-cap-label="">/);
  assert.match(figures, /<span class="capPrice"><span>Price <\/span><strong>.*data-market-fact="24h volume".*data-market-fact="Liquidity".*data-market-fact="Holders".*data-market-fact="ATH".*data-market-fact="Supply"/);
  // A row pressed on Home brings its own figures to the same place.
  assert.match(renderToStaticMarkup(<CoinLoading price={<b>$1</b>} />), /<div class="headerPrice"><b>\$1<\/b><\/div>/);
});

test("the trade ticket and Checks hold their own space while they load, named for assistive technology", () => {
  assert.match(renderToStaticMarkup(<TradeLoading />), /^<div aria-busy="true" aria-label="Loading trading"[^>]*ticket[^>]*><span aria-hidden="true" class="[^"]*direction/);
  const checks = renderToStaticMarkup(<ChecksLoading />);
  assert.match(checks, /^<section class="[^"]*checks[^"]*" data-coin-surface="" aria-labelledby="coin-checks">/);
  assert.match(checks, /<h2 class="riskTitle" id="coin-checks">Risk<\/h2>.*aria-label="Loading checks"/);
});
