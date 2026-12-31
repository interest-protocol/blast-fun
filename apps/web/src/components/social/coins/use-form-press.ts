import { useLayoutEffect, useRef } from "react";

/** Taken at a press: a signal that ends once its form is closed or left (`shown` false, or gone). */
export function useFormPress(shown: boolean): () => AbortSignal {
  const stay = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    if (!shown) return;
    const controller = new AbortController();
    stay.current = controller;
    return () => controller.abort();
  }, [shown]);
  return () => stay.current?.signal ?? AbortSignal.abort();
}
