import "./lib/zod-without-eval";
import { finishHomeStart, startHomeMarket } from "./lib/live-stream/home-start";
import { showProgress } from "./lib/first-tap-progress";
import { watchFirstTap } from "./lib/first-tap";
import { commitPageView, restorePageView, startPageTransition } from "./lib/live-stream/page-timing-browser";

if (typeof window !== "undefined") {
  watchFirstTap(showProgress);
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
