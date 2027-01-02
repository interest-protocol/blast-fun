import type { QueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";

import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { presaleDetailQuery } from "../presale-queries";

/** Why the last buy did not go in; `cancelled` when the trader said no in the wallet (a calm status, not an alert). */
type Refusal = Readonly<{ message: string; cancelled: boolean }>;

/** The sale closed or its coin launched, as last read: something else stands where its form was. */
function saleOver(queries: QueryClient, presaleId: string): boolean {
  const sale = queries.getQueryData(presaleDetailQuery(presaleId).queryKey)?.presale as Partial<SocialPresaleDetail["presale"]> | undefined;
  return sale !== undefined && (sale.phase !== "open" || (sale.end_ms ?? Infinity) <= Date.now());
}

/**
 * What the form says about a buy that did not go in. When the form is not there to say it, a toast does: the sale
 * closed or launched and something else took the form's place, or the trader closed its window with the wallet open.
 */
export function useRefusal(presaleId: string, active: boolean): readonly [Refusal | null, (next: Refusal | null) => void] {
  const toast = useToast();
  const queries = useAppQueryClient();
  const [refused, setRefused] = useState<Refusal | null>(null);
  const onScreen = useRef(false);
  /** The words that stand in the form on screen, and nowhere else. */
  const said = useRef<string | null>(null);

  useEffect(() => {
    onScreen.current = active;
    // The trader closed the window on these words.
    if (!active) said.current = null;
    return () => { onScreen.current = false; };
  }, [active]);

  useEffect(() => () => {
    if (said.current !== null && saleOver(queries, presaleId)) toast(said.current, { tone: "error" });
    said.current = null;
  }, [presaleId, queries, toast]);

  const refuse = useCallback((next: Refusal | null) => {
    const words = next && !next.cancelled ? next.message : null;
    setRefused(next);
    said.current = onScreen.current ? words : null;
    if (words !== null && !onScreen.current) toast(words, { tone: "error" });
  }, [toast]);

  return [refused, refuse];
}
