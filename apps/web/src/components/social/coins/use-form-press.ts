import { useLayoutEffect, useRef } from "react";

/** Taken at a press: a signal that ends once its form is closed or left (`shown` false, or gone), or belongs to another wallet or none (`wallet`). */
export function useFormPress(shown: boolean, wallet: string | null): () => AbortSignal {
  const stay = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    if (!shown || !wallet) return;
    const controller = new AbortController();
    stay.current = controller;
    return () => controller.abort();
  }, [shown, wallet]);
  return () => stay.current?.signal ?? AbortSignal.abort();
}

/**
 * `press`, which ends with its page too. The Blast wallet signs right on it, so hiding the page ends that press as well.
 * Take it at the press, before anything is waited for: a page that hides later is heard only from then on.
 * Any other wallet may hide the page itself, to ask: there the time a signature may take is the limit.
 */
export function pressOnPage(press: AbortSignal, signer: "privy" | (string & {})): AbortSignal {
  const page = new AbortController();
  const leave = () => page.abort();
  if (signer === "privy" && document.hidden) leave();
  window.addEventListener("pagehide", leave, { once: true, signal: press });
  if (signer === "privy") document.addEventListener("visibilitychange", leave, { once: true, signal: press });
  return AbortSignal.any([press, page.signal]);
}
