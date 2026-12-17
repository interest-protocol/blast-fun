"use client";

import type { ReactNode } from "react";

import { Button } from "#web/components/blast-ui/Button.tsx";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { presalePreviewUrl } from "#web/modules/presale/share/metadata.ts";
import { fundingState } from "@blast/core/modules/presale/presentation.ts";
import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";
import { opensAt } from "@blast/core/web/format.ts";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";

import { cx } from "./cx";
import { useSaleDetails } from "./SaleDetails";

/**
 * What the creator does next, by the sale's stage. The contract fixes every
 * term at publish, so nothing here edits the sale: sharing is the creator's
 * one lever while it raises. Blast's keeper closes the sale when it ends (or
 * fills under a hard cap), launches the pool for a funded sale and refunds a
 * missed one, so the creator never has to press close or launch.
 */
export type CreatorStep = Readonly<{ title: string; tone: "upcoming" | "open" | "funded" | "closed"; say: ReactNode; share: boolean }>;

export function creatorNextStep(detail: SocialPresaleDetail, now: number): CreatorStep | null {
  const sale = detail.presale;
  const funding = fundingState(detail, now);
  const venue = <DexIdentity iconOnly venue={sale.venue} />;
  if (sale.phase === "pending") {
    const opens = opensAt(sale.start_ms);
    return { title: "Opens soon", tone: "upcoming", say: opens === null ? "Share it so backers are ready when it opens." : <>Opens <DateStamp at={opens} label="presale opening time" />. Share it so backers are ready.</>, share: true };
  }
  if (sale.phase === "funded") return { title: "Funded", tone: "funded", say: <>Blast launches the pool on {venue} for you. Backers claim once it trades.</>, share: false };
  if ((sale.phase === "open" || sale.phase === "closed") && !funding.open) return { title: "Closed", tone: "closed", say: "Blast is settling it on Sui. A funded sale launches by itself; a missed one refunds backers.", share: false };
  if (sale.phase === "open") {
    const reached = funding.relationship === "reached" || funding.relationship === "oversubscribed";
    return {
      title: reached ? "Target reached" : "Live",
      tone: "open",
      say: reached
        ? <>When it closes, Blast launches the pool on {venue} for you.</>
        : <>Share it to fill it. At the target Blast launches the pool on {venue}; under it, backers are refunded.</>,
      share: true,
    };
  }
  return null;
}

/** The creator's own card on their sale (the cap holder, from the details read): the stage, the next step, and Share while it raises. */
export function CreatorNextStep({ detail, now }: Readonly<{ detail: SocialPresaleDetail; now: number }>) {
  const { editable, metadata } = useSaleDetails(detail.presale);
  const toast = useToast();
  const step = editable ? creatorNextStep(detail, now) : null;
  if (!step) return null;
  const url = presalePreviewUrl({ ...detail.presale, metadata });
  async function share() {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ url, title: `${detail.presale.name} on Blast` });
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError")) toast("Sharing isn't allowed here");
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      toast("Link copied");
    } catch {
      toast("Copying isn't allowed here");
    }
  }
  return (
    <section aria-label="Your presale" className={cx("card side-box")}>
      <div className={cx("side-h")}>
        <h2>Your presale</h2>
        <span className="status" data-tone={step.tone}>{step.title}</span>
      </div>
      <p className={cx("plain flush")}>{step.say}</p>
      {step.share ? <Button onClick={() => void share()} size="lg" variant="secondary">Share presale</Button> : null}
    </section>
  );
}
