import { useEffect, useSyncExternalStore } from "react";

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
// A curated coin's mark is ours: chain metadata and presale rows describe the same coin, but their
// art is whatever its issuer uploaded (ETH arrives as a pale square, TURBOS on a dark disc), so one
// coin would wear two different pictures across Home, Portfolio and a coin page. Every other coin
// keeps the icon its own metadata carries.
export function coinLogoUrl(src: string | null | undefined, canonical: string | undefined, failed: (url: string) => boolean) {
  return [canonical, src].find(value => value && /^(https:\/\/|data:image\/|\/(?!\/))/.test(value) && !failed(value));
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
