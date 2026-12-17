"use client";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { PendingStatus, SkeletonBox } from "#web/components/blast-ui/Skeleton.tsx";
import Image from "next/image";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { PnlReplay as ReplayRead } from "@blast/core/web/contracts/pnl.ts";
import { referralPath } from "@blast/core/modules/social/referrals/contracts.ts";
import { Sheet, SheetClose, SheetCta, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { useSocialViewer } from "../SignInGate";
import { sharePnlCardOnX } from "./pnl-card-sharing";
import { fetchPnlReplay } from "./pnl-client.ts";
import { pnlCardDescription, pnlCardPng, type PnlCard } from "#web/components/blast-ui/blocks/profile/pnl-card.ts";
import { cardReplay, replayScope } from "#web/components/blast-ui/blocks/profile/card-replay.ts";
import { exportableReplay, replayPng, SHARE_H, SHARE_W } from "#web/components/blast-ui/blocks/profile/replay-export.ts";
import { PnlReplayArt, PnlReplayCard } from "#web/components/blast-ui/blocks/profile/PnlReplayCard.tsx";
import type { PnlReplay } from "#web/components/blast-ui/blocks/profile/pnl-replay.ts";
import { fontCss } from "#web/components/blast-ui/social-card-fonts.ts";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";

type RenderedCard = { url: string; file: File; card: PnlCard; attempt: number; };

function CardActions({ image, filename, sharing, status, share, shareOnX, retry }: Readonly<{
  image: { url: string; file: File } | null; filename: string; sharing: boolean; status: string;
  share: () => void; shareOnX: () => void; retry: () => void;
}>) {
  return <SheetCta className={styles.pnlCardActions}>
    {image ? <>
      <KitButton variant="primary" disabled={sharing} onClick={shareOnX}>{sharing ? <LoadingIndicator label="Preparing your card link">Share on X</LoadingIndicator> : "Share on X"}</KitButton>
      <a className="btn btn-line" download={filename} href={image.url}>Download PNG</a>
      {typeof navigator !== "undefined" && navigator.canShare?.({ files: [image.file] }) ? <KitButton variant="line" disabled={sharing} onClick={share}>{sharing ? <LoadingIndicator label="Sharing card">Share card</LoadingIndicator> : "Share card"}</KitButton> : null}
    </> : status === "Card could not render. Try again." ? <KitButton variant="line" onClick={retry}>Retry card</KitButton> : null}
  </SheetCta>;
}

function CardPreview({ card, failed, image, replay }: Readonly<{ card: PnlCard; failed: boolean; image: RenderedCard | null; replay: PnlReplay | null | undefined }>) {
  // The replay plays at once; the PNG it shares renders behind it from the last frame.
  if (replay) return <PnlReplayCard replay={replay} />;
  if (replay === undefined) return <div aria-busy className={styles.pnlReplaySlot}><SkeletonBox className={styles.pnlCardSkeleton} /><PendingStatus label="Loading your trades" /></div>;
  return <div aria-busy={!image && !failed} className={styles.pnlCardCanvas}>
    {image ? <Image alt={pnlCardDescription(card)} className={styles.pnlCardPreview} height={SHARE_H} src={image.url} unoptimized width={SHARE_W} /> : failed ? null : <><SkeletonBox className={styles.pnlCardSkeleton} /><PendingStatus label="Creating PnL card" /></>}
  </div>;
}

function cardLabel(card: PnlCard) {
  if (card.asset) return `$${card.asset.symbol} · ${card.period ?? "Since launch"}`;
  if (card.wallet) return "Wallet · Blast launches";
  return card.days ? "All linked wallets · " + card.days + " days" : "All linked wallets · Since launch";
}

export default function PnlCardSheet({ card, onClose }: Readonly<{ card: PnlCard; onClose: () => void }>) {
  const viewer = useSocialViewer();
  const heading = useId();
  const shareRequest = useRef<AbortController | null>(null);
  const [open, setOpen] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [rendered, setRendered] = useState<RenderedCard | null>(null);
  const image = rendered?.card === card && rendered.attempt === attempt ? rendered : null;
  const [status, setStatus] = useState("Creating PnL card…");
  const [sharing, setSharing] = useState(false);
  const filename = `blast-pnl-${card.callsign}-${card.asset?.symbol ?? (card.days ? card.days + "d" : "since-launch")}`.replace(/[^a-z0-9_-]/gi, "_").slice(0, 160) + ".png";

  useEffect(() => () => { shareRequest.current?.abort(); }, []);

  function close() {
    shareRequest.current?.abort();
    setOpen(false);
  }

  // The replay's line and dated trades. An API without the replay read (or a failed read) keeps the still card.
  const [nowMs] = useState(() => Date.now());
  const [read, setRead] = useState<{ card: PnlCard; body: ReplayRead | null } | null>(null);
  const getAccessToken = viewer.getAccessToken;
  useEffect(() => {
    const scope = replayScope(card);
    if (!scope) return;
    const controller = new AbortController();
    fetchPnlReplay({ getAccessToken: getAccessToken ?? (async () => null), signal: controller.signal }, scope)
      .catch(() => null)
      .then(result => { if (!controller.signal.aborted) setRead({ card, body: result?.status === "ok" ? result.body : null }); });
    return () => controller.abort();
  }, [card, getAccessToken]);
  const loaded = !replayScope(card) || read?.card === card;
  /** undefined while the read is out; null when the still card stands in. */
  const replay = useMemo(() => loaded ? cardReplay(card, read?.card === card ? read.body : null, nowMs) : undefined, [card, loaded, read, nowMs]);

  // The share PNG is the replay's last frame, drawn off screen with embedded fonts and pictures.
  const stage = useRef<HTMLDivElement>(null);
  const [staged, setStaged] = useState<{ replay: PnlReplay; source: PnlReplay; fonts: string[] | undefined; attempt: number } | null>(null);

  function finish(blob: Blob, cancelled: () => boolean, keep: (url: string) => void) {
    if (cancelled()) return;
    const url = URL.createObjectURL(blob);
    keep(url);
    setRendered({ url, file: new File([blob], filename, { type: "image/png" }), card, attempt });
    setStatus("");
  }

  useEffect(() => {
    if (replay === undefined) return;
    let cancelled = false;
    let url: string | undefined;
    const fail = () => { if (!cancelled) setStatus("Card could not render. Try again."); };
    if (replay) exportableReplay(replay).then(ready => { if (!cancelled) setStaged({ ...ready, source: replay, attempt }); }).catch(fail);
    else pnlCardPng(card).then(blob => finish(blob, () => cancelled, u => { url = u; })).catch(fail);
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
    // finish reads the same card, filename and attempt this effect runs for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card, replay, filename, attempt]);

  useEffect(() => {
    const art = stage.current?.querySelector("svg");
    if (!staged || staged.source !== replay || staged.attempt !== attempt || !art) return;
    let cancelled = false;
    let url: string | undefined;
    replayPng(art).then(blob => finish(blob, () => cancelled, u => { url = u; })).catch(() => { if (!cancelled) setStatus("Card could not render. Try again."); });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staged]);

  async function share() {
    if (!image || sharing) return;
    setSharing(true);
    setStatus("");
    try {
      await navigator.share({ files: [image.file], title: "My Blast PnL", url: new URL(referralPath(card.callsign), window.location.origin).href });
      setStatus("Card shared.");
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) setStatus("Sharing unavailable. Download the PNG instead.");
    }
    setSharing(false);
  }

  async function shareOnX() {
    if (!image || sharing) return;
    const controller = new AbortController();
    shareRequest.current = controller;
    setSharing(true);
    setStatus("Preparing your card link…");
    const message = await sharePnlCardOnX(image.file, { getAccessToken: viewer.getAccessToken ?? (async () => null) }, controller);
    if (!controller.signal.aborted) setStatus(message);
    setSharing(false);
    shareRequest.current = null;
  }

  return <Sheet hasCta labelledBy={heading} onClosed={onClose} onRequestClose={close} open={open}>
    <SheetClose onClick={close} />
    <SheetHeading id={heading} title="Your PnL card" lead={<span className={styles.pnlCardLabel}>{cardLabel(card)}</span>} />
    <p className={styles.pnlNote}>Share on X creates a public card link. Your portfolio settings stay the same.</p>
    <CardPreview card={card} failed={status === "Card could not render. Try again."} image={image} replay={replay} />
    {staged && staged.source === replay ? <div aria-hidden className={styles.pnlReplayStage} ref={stage}>
      <PnlReplayArt replay={staged.replay} progress={1} fonts={staged.fonts ? <style>{fontCss(staged.fonts)}</style> : null} />
    </div> : null}
    {card.returnText ? <p className={styles.pnlNote}>
      {card.days ? "Return on opening value plus purchases." : "Return on total purchases."}
      {card.values?.length ? " Line shows trading PnL over the selected period." : null}
    </p> : null}
    <p aria-live="polite" className={styles.pnlNote} role="status">{status === "Creating PnL card…" || sharing ? <span className="sr">{status}</span> : status}</p>
    <CardActions filename={filename} image={image} retry={() => { setStatus("Creating PnL card…"); setAttempt(attempt + 1); }} share={() => void share()} shareOnX={() => void shareOnX()} sharing={sharing} status={status} />
  </Sheet>;
}
