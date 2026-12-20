"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { PnlReplay as ReplayRead } from "@blast/core/web/contracts/pnl.ts";
import { pnlCardPng, type PnlCard } from "#web/components/blast-ui/blocks/profile/pnl-card.ts";
import { cardReplay, replayScope } from "#web/components/blast-ui/blocks/profile/card-replay.ts";
import { exportableReplay, replayPng } from "#web/components/blast-ui/blocks/profile/replay-export.ts";
import { canRecordReplay, replayVideo } from "#web/components/blast-ui/blocks/profile/replay-video.tsx";
import { PnlReplayArt } from "#web/components/blast-ui/blocks/profile/PnlReplayCard.tsx";
import { canPlay, type PnlReplay } from "#web/components/blast-ui/blocks/profile/pnl-replay.ts";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import { useSocialViewer } from "../SignInGate";
import { fetchPnlReplay } from "./pnl-client.ts";

/**
 * The card's replay: undefined while its read is out, null when the still card stands in (a wallet card, an API
 * without the replay read, a failed read or nothing honest to draw).
 */
export function usePnlReplay(card: PnlCard): PnlReplay | null | undefined {
  const { getAccessToken } = useSocialViewer();
  const [nowMs] = useState(() => Date.now());
  const [read, setRead] = useState<{ card: PnlCard; body: ReplayRead | null } | null>(null);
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
  const body = read?.card === card ? read.body : null;
  return useMemo(() => loaded ? cardReplay(card, body, nowMs) : undefined, [card, loaded, body, nowMs]);
}

type Staged = { replay: PnlReplay; source: PnlReplay; fonts: string[] | undefined; key: string };
export type CardImage = Readonly<{ url: string; file: File; key: string }>;

/** Draws a PNG (or records a video), hands it on as an object URL and frees that URL when the effect that made it ends. */
function produce(make: () => Promise<Blob>, filename: string, key: string, onImage: (image: CardImage) => void, onFail: () => void, type = "image/png") {
  let cancelled = false;
  let url: string | undefined;
  make().then(blob => {
    if (cancelled) return;
    url = URL.createObjectURL(blob);
    onImage({ url, file: new File([blob], filename, { type }), key });
  }, () => { if (!cancelled) onFail(); });
  return () => {
    cancelled = true;
    if (url) URL.revokeObjectURL(url);
  };
}

/** The replay's last frame, laid out off screen with embedded fonts and pictures, handed back as the PNG. */
function ReplayStage({ staged, filename, onImage, onFail }: Readonly<{ staged: Staged; filename: string; onImage: (image: CardImage) => void; onFail: () => void }>) {
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const art = stage.current?.querySelector("svg");
    return art ? produce(() => replayPng(art), filename, staged.key, onImage, onFail) : undefined;
  }, [staged, filename, onImage, onFail]);
  return <div aria-hidden className={styles.pnlReplayStage} ref={stage}>
    <PnlReplayArt replay={staged.replay} progress={1} fontData={staged.fonts} />
  </div>;
}

/**
 * The replay as an MP4 for Download and Share, made once the card is staged so it is ready (a second or two later)
 * before a press needs it. null while it is made, and for good when this browser can't encode video or it failed.
 */
function useReplayVideo(staged: Staged | null, key: string, filename: string) {
  const [made, setMade] = useState<{ key: string; video: CardImage | null } | null>(null);
  useEffect(() => {
    if (!staged || !canPlay(staged.replay)) return;
    const controller = new AbortController();
    const make = async () => {
      if (!await canRecordReplay()) throw new Error("This browser can’t make video.");
      return replayVideo(staged.replay, staged.fonts, controller.signal);
    };
    const done = produce(make, filename.replace(/\.png$/, ".mp4"), key, video => setMade({ key, video }), () => setMade({ key, video: null }), "video/mp4");
    return () => { controller.abort(); done(); };
  }, [staged, key, filename]);
  return made?.key === key ? { video: made.video, recording: false } : { video: null, recording: Boolean(staged && canPlay(staged.replay)) };
}

/** The PNG Download and Share use: the replay's last frame when there is a replay, else the still card. */
export function usePnlCardImage(card: PnlCard | null, replay: PnlReplay | null | undefined, key: string, filename: string) {
  const [image, setImage] = useState<CardImage | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [staged, setStaged] = useState<Staged | null>(null);
  const fail = useMemo(() => () => setFailed(key), [key]);

  useEffect(() => {
    if (replay === null && card) return produce(() => pnlCardPng(card), filename, key, setImage, fail);
    if (!replay) return;
    let cancelled = false;
    exportableReplay(replay).then(ready => { if (!cancelled) setStaged({ ...ready, source: replay, key }); }, () => { if (!cancelled) fail(); });
    return () => { cancelled = true; };
  }, [card, replay, key, filename, fail]);

  const live = staged && staged.source === replay && staged.key === key ? staged : null;
  const stage: ReactNode = live ? <ReplayStage staged={live} filename={filename} onImage={setImage} onFail={fail} /> : null;
  const { video, recording } = useReplayVideo(live, key, filename);
  return { image: image?.key === key ? image : null, failed: failed === key, stage, video, recording };
}
