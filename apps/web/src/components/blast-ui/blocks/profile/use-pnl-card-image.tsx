"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useStartCovered } from "../../covered-pictures.ts";
import { pnlCardPng, type PnlCard } from "./pnl-card.ts";
import { exportableReplay, replayPng } from "./replay-export.ts";
import { replayVideo } from "./replay-video.tsx";
import { PnlReplayArt } from "./PnlReplayCard.tsx";
import { canPlay, type PnlReplay } from "./pnl-replay.ts";
import styles from "./Profile.module.css";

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
 * The replay as an MP4 for Download and Share, made once the card is staged so it is ready
 * before a press needs it. null while it is made, and for good when this browser can't encode video or it failed.
 */
function useReplayVideo(staged: Staged | null, key: string, filename: string) {
  const [made, setMade] = useState<{ key: string; video: CardImage | null } | null>(null);
  useEffect(() => {
    if (!staged || !canPlay(staged.replay)) return;
    const controller = new AbortController();
    const make = () => replayVideo(staged.replay, staged.fonts, controller.signal);
    const done = produce(make, filename.replace(/\.png$/, ".mp4"), key, video => setMade({ key, video }), () => setMade({ key, video: null }), "video/mp4");
    return () => { controller.abort(); done(); };
  }, [staged, key, filename]);
  return made?.key === key ? { video: made.video, recording: false } : { video: null, recording: Boolean(staged && canPlay(staged.replay)) };
}

/** The PNG Download and Share use: the replay's last frame when there is a replay, else the still card. `icons`: the pictures on it, without the ones it left out as covered. */
export function usePnlCardImage(card: PnlCard | null, replay: PnlReplay | null | undefined, name: string, filename: string) {
  // A picture covered while the card is open leaves it: the file made with it on is no longer this card's.
  const icons = [card?.asset?.icon_url, replay?.coin?.icon, ...replay?.marks.map((mark) => mark.icon) ?? []];
  const covered = useStartCovered(icons);
  const key = [name, covered].join("#");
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
  return { image: image?.key === key ? image : null, failed: failed === key, stage, video, recording, icons: icons.filter((_, i) => covered[i] === "0") };
}
