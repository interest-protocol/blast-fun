import "./lib/zod-without-eval";
import { watchEarlyBuy } from "./components/blast-ui/kit/early-quick-buy";
import { coinCatalogSlot } from "@blast/core/modules/social/coins/coin-catalog-slot.ts";
import { pageCoinsJson } from "./lib/page-coins";
import { finishHomeStart, startHomeMarket } from "./lib/live-stream/home-start";
import { showProgress } from "./lib/first-tap-progress";
import { watchFirstTap } from "./lib/first-tap";
import { commitPageView, restorePageView, startPageTransition } from "./lib/live-stream/page-timing-browser";

if (typeof window !== "undefined") {
  coinCatalogSlot.read = () => JSON.parse(pageCoinsJson() ?? "null");
  // A page that was built ahead (Terms, Privacy, 404) has no coins. There the browser follows a link by itself, so the
  // next page loads in full and brings them.
  window.addEventListener("click", (event) => {
    if (pageCoinsJson() === null && event.target instanceof Element && event.target.closest("a[href]")) event.stopPropagation();
  }, { capture: true });
  watchFirstTap(showProgress);
  // Loaded on the press: the message's code must not delay the page. When it does not come, the press goes unanswered.
  watchEarlyBuy((pressedAt) => void import("./components/blast-ui/kit/quick-buy-wallet").then((wallet) => wallet.answerEarlyBuy(pressedAt), () => undefined));
  startHomeMarket();
  commitPageView(window.location.pathname);
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) restorePageView(window.location.pathname);
  });
}

export function onRouterTransitionStart(url: string) {
  finishHomeStart();
  startPageTransition(new URL(url, location.href).pathname, performance.now());
}
