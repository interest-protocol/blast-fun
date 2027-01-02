import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";

import { isSaleDetail, useSaleInterval } from "#web/components/presale-pages/presales-client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { presaleDetailQuery } from "../presale-queries";
import { isOlderRead } from "./commit-view";

/**
 * The sale's public read, for the raise an open form shows. A page or window that shows the sale reads it already, so its
 * form only listens. `reads`: nothing around the form does, so it asks the server itself.
 * An answer older than the one on screen, and one that comes while the window closes (`active` off), change nothing.
 */
export function useSaleAround(presaleId: string, { active, reads = false }: Readonly<{ active: boolean; reads?: boolean }>): SocialPresaleDetail | undefined {
  const refetchInterval = useSaleInterval(presaleId);
  const { data } = useQuery({ ...presaleDetailQuery(presaleId), enabled: reads, refetchInterval }, useAppQueryClient());
  const [held, setHeld] = useState<SocialPresaleDetail>();
  const shown = held?.presale.presale_id === presaleId ? held : undefined;
  if (!active || data === shown || !isSaleDetail(data, presaleId) || (shown && isOlderRead(data, shown))) return shown;
  setHeld(data);
  return data;
}
