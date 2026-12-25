import type { ReactNode } from "react";

import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { fundingState } from "@blast/core/modules/presale/presentation.ts";
import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";
import { opensAt } from "@blast/core/web/format.ts";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";

/**
 * What the creator does next, by the sale's stage. The contract fixes every
 * term at publish, so nothing here edits the sale: sharing is the creator's
 * one lever while it raises. Blast's keeper closes the sale when it ends (or
 * fills under a hard cap), launches the pool for a funded sale and refunds a
 * missed one, so the creator never has to press close or launch.
 */
export type CreatorStep = Readonly<{ say: ReactNode; share: boolean }>;

export function creatorNextStep(detail: SocialPresaleDetail, now: number): CreatorStep | null {
  const sale = detail.presale;
  const { open, relationship } = fundingState(detail, now);
  const filled = relationship === "reached" || relationship === "oversubscribed";
  const venue = <DexIdentity venue={sale.venue} />;
  if (sale.phase === "pending") {
    const opens = opensAt(sale.start_ms);
    return { say: opens === null ? "Share it so buyers are ready when it opens." : <>Opens <DateStamp at={opens} label="presale opening time" />. Share it so buyers are ready.</>, share: true };
  }
  if (sale.phase !== "open" && sale.phase !== "closed" && sale.phase !== "funded") return null;
  if (!open) return { say: filled ? <>Blast launches it on {venue} for you.</> : "It is not full, so buyers get all their money back.", share: false };
  if (filled) return { say: <>When it closes, Blast launches it on {venue} for you.</>, share: true };
  return { say: <>Share it to fill it. Once full, Blast launches it on {venue}.</>, share: true };
}
