"use client";

import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { PendingStatus, SkeletonBox } from "#web/components/blast-ui/Skeleton.tsx";
import { ActivityError } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { referralPath } from "@blast/core/modules/social/referrals/contracts.ts";
import { Sheet, SheetClose, SheetCta, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { useSocialViewer } from "../SignInGate";
import { sharePnlCardOnX } from "./pnl-card-sharing";
import { usePnlReplay } from "./use-pnl-replay.ts";
import { usePnlCardImage, type CardImage } from "#web/components/blast-ui/blocks/profile/use-pnl-card-image.tsx";
import { pnlCardDescription, type PnlCard } from "#web/components/blast-ui/blocks/profile/pnl-card.ts";
import { SHARE_H, SHARE_W } from "#web/components/blast-ui/blocks/profile/replay-export.ts";
import { PnlReplayCard, PnlReplayFrame } from "#web/components/blast-ui/blocks/profile/PnlReplayCard.tsx";
import type { PnlReplay } from "#web/components/blast-ui/blocks/profile/pnl-replay.ts";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";

const FAILED = "Card could not render. Try again.";

const CREATING = "Creating PnL card…";

const MAKING = "Making your video";

function PendingVideo() {
  return <KitButton variant="line" disabled><LoadingIndicator label={MAKING}>Video</LoadingIndicator></KitButton>;
}

function MakingVideo() {
  return <>
    <PendingVideo />
    <KitButton variant="line" disabled><LoadingIndicator label={MAKING}>Share</LoadingIndicator></KitButton>
  </>;
}

/** Download and Share hand on the replay video once it is recorded; the PNG when there is no video. */
function SaveActions({ file, recording, sharing, share }: Readonly<{ file: CardImage; recording: boolean; sharing: boolean; share: () => void }>) {
  if (recording) return <MakingVideo />;
  const canShare = typeof navigator !== "undefined" && navigator.canShare?.({ files: [file.file] });
  return <>
    <KitButtonLink variant="line" prefetch={false} download={file.file.name} href={file.url}>{file.file.type === "video/mp4" ? "Video" : "PNG"}</KitButtonLink>
    {canShare ? <KitButton variant="line" disabled={sharing} onClick={share}>{sharing ? <LoadingIndicator label="Sharing card">Share</LoadingIndicator> : "Share"}</KitButton> : null}
  </>;
}

function RetryCard({ retry }: Readonly<{ retry: () => void }>) {
  return <SheetCta className={styles.pnlCardActions}><KitButton variant="line" onClick={retry}>Retry card</KitButton></SheetCta>;
}

/** The row's buttons are in their places from the start, so they never push the sheet up when the card is ready. */
function CardActions({ plays, image, video, recording, sharing, failed, share, shareOnX, retry }: Readonly<{
  plays: boolean; image: CardImage | null; video: CardImage | null; recording: boolean; sharing: boolean; failed: boolean;
  share: () => void; shareOnX: () => void; retry: () => void;
}>) {
  if (failed && !image) return <RetryCard retry={retry} />;
  if (!image) return <SheetCta className={styles.pnlCardActions}>
    <KitButton variant="primary" disabled>Share on X</KitButton>
    <KitButton variant="line" disabled>PNG</KitButton>
    {plays ? <MakingVideo /> : null}
  </SheetCta>;
  return <SheetCta className={styles.pnlCardActions}>
    <KitButton variant="primary" loading={sharing} loadingLabel="Preparing your card link" onClick={shareOnX}>Share on X</KitButton>
    {video || recording ? <KitButtonLink variant="line" prefetch={false} download={image.file.name} href={image.url}>PNG</KitButtonLink> : null}
    <SaveActions file={video ?? image} recording={recording} sharing={sharing} share={share} />
  </SheetCta>;
}

/** Somebody else's card: a picture and a video to keep, in their places from the start. */
function VisitorActions({ plays, image, video, recording, failed, retry }: Readonly<{
  plays: boolean; image: CardImage | null; video: CardImage | null; recording: boolean; failed: boolean; retry: () => void;
}>) {
  if (failed && !image) return <RetryCard retry={retry} />;
  return <SheetCta className={styles.pnlCardActions}>
    {image ? <KitButtonLink variant="primary" prefetch={false} download={image.file.name} href={image.url}>Download PNG</KitButtonLink>
      : <KitButton variant="primary" disabled>Download PNG</KitButton>}
    {video ? <KitButtonLink variant="line" prefetch={false} download={video.file.name} href={video.url}>Video</KitButtonLink> : null}
    {!video && (recording || (plays && !image)) ? <PendingVideo /> : null}
  </SheetCta>;
}

function CardPreview({ card, failed, image, replay }: Readonly<{ card: PnlCard; failed: boolean; image: CardImage | null; replay: PnlReplay | null | undefined }>) {
  // The replay plays at once; the PNG it shares renders behind it from the last frame.
  if (replay) return <div className={styles.pnlReplayFit}><PnlReplayCard replay={replay} /></div>;
  if (replay === undefined) return <div className={styles.pnlReplayFit}><PnlReplayFrame loading="Loading the trades" /></div>;
  return <div aria-busy={!image && !failed} className={styles.pnlCardCanvas}>
    {/* A browser-only object URL. It never goes to the image optimizer. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {image ? <img alt={pnlCardDescription(card)} className={styles.pnlCardPreview} height={SHARE_H} src={image.url} width={SHARE_W} /> : failed ? null : <><SkeletonBox className={styles.pnlCardSkeleton} /><PendingStatus label="Creating PnL card" /></>}
  </div>;
}

function cardLabel(card: PnlCard) {
  if (card.asset) return `$${card.asset.symbol} · ${card.period ?? "Since launch"}`;
  if (card.wallet) return "Wallet · Blast launches";
  return card.days ? "All linked wallets · " + card.days + " days" : "All linked wallets · Since launch";
}

type CardProps = Readonly<{ card: PnlCard; onClose: () => void }>;

/** One PnL card, playing. Yours can be shared; anyone else's can be saved. */
export default function PnlCardSheet({ card: snapshot, avatar, publicOnly = false, onClose }: CardProps & { avatar?: string | null; publicOnly?: boolean }) {
  const card = useMemo(() => avatar ? { ...snapshot, avatar } : snapshot, [avatar, snapshot]);
  const viewer = useSocialViewer();
  const heading = useId();
  const shareRequest = useRef<AbortController | null>(null);
  const [open, setOpen] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [note, setStatus] = useState("");
  const [sharing, setSharing] = useState(false);
  const filename = `blast-pnl-${card.callsign}-${card.asset?.symbol ?? (card.days ? card.days + "d" : "since-launch")}`.replace(/[^a-z0-9_-]/gi, "_").slice(0, 160) + ".png";

  useEffect(() => () => { shareRequest.current?.abort(); }, []);

  function close() {
    shareRequest.current?.abort();
    setOpen(false);
  }

  const { replay, failed: unread, retry: readAgain } = usePnlReplay(card, publicOnly);
  const { image, failed, stage, video, recording } = usePnlCardImage(card, replay, filename + "#" + attempt, filename);
  const status = failed ? FAILED : image || unread ? note : CREATING;

  function retry() {
    setStatus("");
    if (unread) readAgain();
    else setAttempt(attempt + 1);
  }

  async function share() {
    const file = video ?? image;
    if (!file || sharing) return;
    setSharing(true);
    setStatus("");
    try {
      await navigator.share({ files: [file.file], title: "My Blast PnL", url: new URL(referralPath(card.callsign), window.location.origin).href });
      setStatus("Card shared.");
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) setStatus("Sharing unavailable. Download the card instead.");
    }
    setSharing(false);
  }

  async function shareOnX() {
    if (!image || sharing) return;
    const controller = new AbortController();
    shareRequest.current = controller;
    setSharing(true);
    setStatus("Preparing your card link…");
    const message = await sharePnlCardOnX(image, { getAccessToken: viewer.getAccessToken ?? (async () => null) }, controller);
    if (!controller.signal.aborted) setStatus(message);
    setSharing(false);
    shareRequest.current = null;
  }

  return <Sheet hasCta labelledBy={heading} onClosed={onClose} onRequestClose={close} open={open}>
    <SheetClose onClick={close} />
    {/* The replay names its own scope (Portfolio · All time, $COIN · Open position), so the lead only heads the still card. */}
    <SheetHeading id={heading} title={publicOnly ? "@" + card.callsign + " · PnL card" : "Your PnL card"} lead={replay !== null ? undefined : <span className={styles.pnlCardLabel}>{cardLabel(card)}</span>} />
    {unread ? <div className={styles.pnlReplayFit}><PnlReplayFrame><ActivityError title="The trades could not load." /></PnlReplayFrame></div>
      : <CardPreview card={card} failed={failed} image={image} replay={replay} />}
    {stage}
    {/* Below the card, so the whole replay and its controls fit one short phone screen. */}
    <p className={styles.pnlNote}>
      {card.returnText ? card.days ? "Return on opening value plus purchases. " : "Return on total purchases. " : null}
      {publicOnly ? null : "Share on X creates a public card link."}
    </p>
    <p aria-live="polite" className={styles.pnlNote} role="status">{status === CREATING || sharing ? <span className="sr">{status}</span> : status}</p>
    {publicOnly ? <VisitorActions plays={replay !== null} image={image} video={video} recording={recording} retry={retry} failed={failed || unread} />
      : <CardActions plays={replay !== null} image={image} video={video} recording={recording} retry={retry} failed={failed || unread} share={() => void share()} shareOnX={() => void shareOnX()} sharing={sharing} />}
  </Sheet>;
}
