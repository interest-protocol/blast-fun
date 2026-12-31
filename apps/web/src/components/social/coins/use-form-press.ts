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

