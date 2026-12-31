"use client";

import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Tag, TagButton } from "#web/components/blast-ui/kit/Tag.tsx";
import { withAnyAbort } from "#web/lib/any-abort.ts";
import { PublicError, publicErrorMessage, responseError, responseDiagnostic, diagnosticMessage } from "#web/lib/errors.ts";

import { useEffect, useRef, useState } from "react";
import { Sheet, SheetClose, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { RetryingCardImage } from "#web/components/mission-control/RetryingCardImage.tsx";
import { ownerCardFilename } from "#web/components/mission-control/owner-card-actions.ts";
import { publicCardImagePath } from "@blast/core/modules/mission-control/card-images/contracts.ts";
import { gatedFetch } from "#web/lib/api-gate-client.ts";
import { CARD_EDITION_NAMES } from "@blast/core/web/card-editions.ts";
import { OWNER_CARD_PATH } from "@blast/core/web/contracts/card-identity.ts";
import { useCardIdentityQuery } from "../card-identity-query";
import { useSocialViewer } from "../SignInGate";
import { socialRequestAuth, type AccessTokenSource } from "../social-fetch";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";

async function crewCardBlob(path: string, getAccessToken: AccessTokenSource | undefined, signal: AbortSignal): Promise<Blob> {
  const auth = path === OWNER_CARD_PATH ? await socialRequestAuth(getAccessToken) : { headers: {}, credentials: "same-origin" as const };
  if (!auth) throw new PublicError("Sign in again to view your crew card.", { code: "authentication_unavailable" });
  return withAnyAbort([signal], 30_000, async (deadline) => {
    const response = await gatedFetch(path, { ...auth, cache: path === OWNER_CARD_PATH ? "no-store" : "default", signal: deadline });
    if (!response.ok) throw responseError(await response.json().catch(() => null), response);
    const blob = await response.blob();
    if (blob.type !== "image/png") throw new PublicError("Crew card unavailable. Try again.", { ...responseDiagnostic(response), code: "invalid_response" });
    return blob;
  });
}

/** Their crew number, beside the handle. It opens the card itself when there is one to see. */
export function ProfileCrewCard({ callsign, own }: Readonly<{ callsign: string; own: boolean }>) {
  const identity = useCardIdentityQuery(callsign);
  const card = identity.data;
  const viewer = useSocialViewer();
  const [open, setOpen] = useState(false);
  const [image, setImage] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => {
    request.current?.abort();
  }, []);
  // Public images need no owner session; unpublished artwork is read only through the authenticated social route.
  const path = card?.published_card_id ? publicCardImagePath(card.published_card_id, "card") : OWNER_CARD_PATH;

  async function viewCard() {
    if (busy) return;
    request.current?.abort();
    setImage(null);
    setOpen(true);
    setBusy(true);
    setStatus("");
    const controller = new AbortController();
    request.current = controller;
    try {
      const blob = await crewCardBlob(path, viewer.getAccessToken, controller.signal).finally(() => setBusy(false));
      if (!controller.signal.aborted) {
        const url = URL.createObjectURL(blob);
        setImage(url);
        setStatus("");
        await new Promise<void>((resolve) => controller.signal.addEventListener("abort", () => resolve(), { once: true }));
        URL.revokeObjectURL(url);
      }
    } catch (error) {
      if (!controller.signal.aborted) setStatus(publicErrorMessage(error, "Crew card unavailable. Try again."));
    }
  }

  function close() {
    request.current?.abort();
    setOpen(false);
  }

  if (!card) return null;
  const crew = "Crew #" + String(card.crew).padStart(4, "0");
  if (!own && !card.published_card_id) return <Tag>{crew}</Tag>;
  return (
    <>
      <TagButton aria-haspopup="dialog" onClick={() => void viewCard()} title={`Season Zero ${CARD_EDITION_NAMES[card.edition]} card`}>{crew}</TagButton>
      <Sheet labelledBy="crew-card-heading" onRequestClose={close} open={open}
        onClosed={() => setImage(null)}>
        <SheetClose onClick={close} />
        <SheetHeading id="crew-card-heading" title={`${CARD_EDITION_NAMES[card.edition]} card`} />
        <p>Season Zero · {crew}</p>
        {busy ? <CrewCardPreviewLoading /> : null}
        {image ? <RetryingCardImage alt={`Season Zero ${CARD_EDITION_NAMES[card.edition]} card for @${callsign}, crew ${card.crew}`} className={styles.crewCardImage} height={1500} onGiveUp={() => setStatus(diagnosticMessage("Card preview unavailable. Try again.", { code: "invalid_response" }))} src={image} unoptimized width={2100} /> : null}
        <p aria-live="polite" hidden={!status} role="status">{status}</p>
        {own && image ? <KitButtonLink download={ownerCardFilename(callsign)} href={image} prefetch={false} variant="ink">Download PNG</KitButtonLink> : null}
        {!busy && status ? <KitButton variant="line" onClick={() => void viewCard()}>Retry card</KitButton> : null}
      </Sheet>
    </>
  );
}

function CrewCardPreviewLoading() {
  return <div aria-busy="true" aria-label="Loading crew card" className={styles.crewCardPreviewLoading} role="status">
    <div aria-hidden="true" className={styles.crewCardPreviewArtwork} />
    <div aria-hidden="true" className={styles.crewCardPreviewDetails}>
      <SkeletonText>Season Zero crew card</SkeletonText>
      <SkeletonText>Edition · Crew #0000</SkeletonText>
    </div>
  </div>;
}
