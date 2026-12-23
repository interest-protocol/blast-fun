import { useEffect, useSyncExternalStore } from "react";
import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";

// A URL has one failure state across tabs, headers and portfolio rows. Retrying
// after a short cooldown lets a transient image failure recover everywhere.
const noFailures = new Map<string, number>();
let failures = noFailures;
const listeners = new Set<() => void>();
const subscribe = (notify: () => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };
const snapshot = () => failures;
const serverSnapshot = () => noFailures;
function publish(next: Map<string, number>) {
  failures = next;
  for (const listener of listeners) listener();
}
/**
 * The one picture a coin wears, on every surface.
 *
 * A curated coin's mark is ours. Chain metadata, presale rows and the Home reads describe the same
 * coin, but the art each carries is whatever its issuer uploaded, and the server prefers that art,
 * so the same coin would wear different pictures on Home, in the portfolio and on its coin page.
 * The lookup happens here rather than at each call site: a surface that only has the coin's key
 * cannot forget to ask. Every other coin keeps the icon its own metadata carries.
 *
 * `coinKey` is the coin type where a surface has one; any other stable key simply finds no curated
 * coin. Curated marks are mainnet identities, so another network keeps the metadata icon.
 */
export function coinLogoUrl(src: string | null | undefined, coinKey: string | null | undefined, failed: (url: string) => boolean, network = "mainnet") {
  const coin = coinKey && network === "mainnet" ? coreCoin(coinKey) : undefined;
  const curated = coin && "siteLogoUrl" in coin ? coin.siteLogoUrl : coin?.logoUrl;
  return [curated, src].find(value => value && /^(https:\/\/|data:image\/|\/(?!\/))/.test(value) && !failed(value));
}

/**
 * Reports an image that finished before React attached its handlers.
 *
 * `onError` only fires for a load that happens after the handler is on the element. An image served
 * from the HTTP cache, or already present in server-rendered markup, can be finished by the time
 * React gets there — and then a failure is never reported and the browser's broken-image icon stays
 * on screen at the picture's full reserved size. A `ref` runs as soon as the element exists, so this
 * reads the outcome off the element instead of waiting to be told: an image that has finished with
 * no pixels has failed, whatever events did or did not fire.
 *
 * It also marks a decoded image ready, which is what fades a coin picture in over its letter.
 */
export function settledImage(image: HTMLImageElement | null, url: string, fail: (url: string) => void): void {
  if (!image?.complete) return;
  if (image.naturalWidth > 0) image.dataset.ready = "";
  else fail(url);
}

export function useCoinImages() {
  const failed = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  useEffect(() => {
    if (!failed.size) return;
    const timeout = setTimeout(() => {
      const now = Date.now();
      publish(new Map([...failures].filter(([, until]) => until > now)));
    }, Math.max(0, Math.min(...failed.values()) - Date.now()));
    return () => clearTimeout(timeout);
  }, [failed]);
  return {
    failed: (url: string) => failed.has(url),
    fail: (url: string) => {
      if (!failures.has(url)) publish(new Map(failures).set(url, Date.now() + 30_000));
    },
  };
}
