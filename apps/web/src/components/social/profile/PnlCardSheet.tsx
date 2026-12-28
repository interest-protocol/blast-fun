"use client";

import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { RetryButton } from "#web/components/blast-ui/kit/RetryButton.tsx";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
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
  return <KitButton disabled><LoadingIndicator label={MAKING}>Video</LoadingIndicator></KitButton>;
}

function MakingVideo() {
  return <>
    <PendingVideo />
    <KitButton disabled><LoadingIndicator label={MAKING}>Share</LoadingIndicator></KitButton>
  </>;
}

/** Download and Share hand on the replay video once it is recorded; the PNG when there is no video. */
function SaveActions({ file, recording, sharing, share }: Readonly<{ file: CardImage; recording: boolean; sharing: boolean; share: () => void }>) {
  if (recording) return <MakingVideo />;
  const canShare = typeof navigator !== "undefined" && navigator.canShare?.({ files: [file.file] });
  return <>
    <KitButtonLink prefetch={false} download={file.file.name} href={file.url}>{file.file.type === "video/mp4" ? "Video" : "PNG"}</KitButtonLink>
    {canShare ? <KitButton disabled={sharing} onClick={share}>{sharing ? <LoadingIndicator label="Sharing card">Share</LoadingIndicator> : "Share"}</KitButton> : null}
  </>;
}

function RetryCard({ retry }: Readonly<{ retry: () => void }>) {
  return <SheetCta className={styles.pnlCardActions}><KitButton size="sm" onClick={retry}>Try again</KitButton></SheetCta>;
}

/** The row's buttons are in their places from the start, so they never push the sheet up when the card is ready. */
function CardActions({ plays, image, video, recording, sharing, failed, share, shareOnX, retry }: Readonly<{
  plays: boolean; image: CardImage | null; video: CardImage | null; recording: boolean; sharing: boolean; failed: boolean;
  share: () => void; shareOnX: () => void; retry: () => void;
}>) {
  if (failed && !image) return <RetryCard retry={retry} />;
  if (!image) return <SheetCta className={styles.pnlCardActions}>
    <KitButton variant="primary" disabled>Share on X</KitButton>
    <KitButton disabled>PNG</KitButton>
    {plays ? <MakingVideo /> : null}
  </SheetCta>;
  return <SheetCta className={styles.pnlCardActions}>
    <KitButton variant="primary" loading={sharing} loadingLabel="Preparing your card link" onClick={shareOnX}>Share on X</KitButton>
    {video || recording ? <KitButtonLink prefetch={false} download={image.file.name} href={image.url}>PNG</KitButtonLink> : null}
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
    {video ? <KitButtonLink prefetch={false} download={video.file.name} href={video.url}>Video</KitButtonLink> : null}
    {!video && (recording || (plays && !image)) ? <PendingVideo /> : null}
  </SheetCta>;
}

/** The trades did not load, so the still card stands there. Said where the playing card has its controls. */
function Unread({ retry }: Readonly<{ retry: () => unknown }>) {
  return <><p className={styles.pnlUnread} role="alert">The trades couldn’t load.</p><RetryButton retry={retry} /></>;
}

function CardPreview({ card, failed, image, notice, replay }: Readonly<{
  card: PnlCard; failed: boolean; image: CardImage | null; notice: ReactNode; replay: PnlReplay | null | undefined;
}>) {
  // The replay plays at once; the PNG it shares renders behind it from the last frame.
  if (replay) return <PnlReplayCard replay={replay} />;
  if (replay === undefined) return <PnlReplayFrame loading="Loading the trades" />;
  return <PnlReplayFrame loading={image || failed ? undefined : "Creating PnL card"} notice={notice}>
    {/* A browser-only object URL. It never goes to the image optimizer. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {image && <img alt={pnlCardDescription(card)} className={styles.pnlCardPreview} height={SHARE_H} src={image.url} width={SHARE_W} />}
  </PnlReplayFrame>;
}

type CardProps = Readonly<{ card: PnlCard; onClose: () => void }>;

/** One PnL card, playing. Yours can be shared; anyone else's can be saved. `quiet`: it opens without its dollar amounts, which a press shows. */
export default function PnlCardSheet({ card: snapshot, avatar, publicOnly = false, quiet = false, onClose }: CardProps & { avatar?: string | null; publicOnly?: boolean; quiet?: boolean }) {
  // Without a return there would be nothing left to tell.
  const canHide = quiet && !!snapshot.returnText;
  const [noAmounts, setNoAmounts] = useState(canHide);
  const read = useMemo(() => avatar ? { ...snapshot, avatar } : snapshot, [avatar, snapshot]);
  const card = useMemo(() => noAmounts ? { ...read, noAmounts: true as const } : read, [noAmounts, read]);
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

  const { replay: played, failed: unread, retry: readAgain } = usePnlReplay(read, publicOnly);
  const replay = useMemo(() => played && noAmounts ? { ...played, noAmounts: true as const } : played, [played, noAmounts]);
  // The still card's picture is not the playing card's, so each has its own key.
  const { image, failed, stage, video, recording } = usePnlCardImage(card, replay, [filename, attempt, unread, noAmounts].join("#"), filename);
  const status = failed ? FAILED : image ? note : CREATING;
  const preview = useRef<HTMLDivElement>(null);
  const wasUnread = useRef(false);

  // The button that asked again goes when the card plays: the focus stays in the sheet.
  useEffect(() => {
    if (wasUnread.current && !unread && document.activeElement === document.body) preview.current?.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true });
    wasUnread.current = unread;
  }, [unread]);

  function retry() {
    setStatus("");
    setAttempt(attempt + 1);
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
    <SheetHeading id={heading} title={publicOnly ? "@" + card.callsign + " · PnL card" : "Your PnL card"} />
    <div className={styles.pnlReplayFit} ref={preview}>
      <CardPreview card={card} failed={failed} image={image} notice={unread && <Unread retry={readAgain} />} replay={replay} />
    </div>
    {stage}
    {canHide ? <KitButton aria-pressed={!noAmounts} className={styles.pnlAmounts} disabled={sharing} onClick={() => setNoAmounts(!noAmounts)} size="sm">{noAmounts ? "Show amounts" : "Hide amounts"}</KitButton> : null}
    {/* Below the card, so the whole replay and its controls fit one short phone screen. */}
    {publicOnly ? null : <p className={styles.pnlNote}>Share on X creates a public card link.</p>}
    <p aria-live="polite" className={styles.pnlNote} role="status">{status === CREATING || sharing ? <span className="sr">{status}</span> : status}</p>
    {publicOnly ? <VisitorActions plays={replay !== null} image={image} video={video} recording={recording} retry={retry} failed={failed} />
      : <CardActions plays={replay !== null} image={image} video={video} recording={recording} retry={retry} failed={failed} share={() => void share()} shareOnX={() => void shareOnX()} sharing={sharing} />}
  </Sheet>;
}
