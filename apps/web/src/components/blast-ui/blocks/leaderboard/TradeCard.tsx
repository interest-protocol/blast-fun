"use client";

import { useContext, useMemo, useState } from "react";
import { hashKey, useQuery } from "@tanstack/react-query";
import { shortAddress } from "@blast/core/web/format.ts";
import type { SmartMoneyFill } from "@blast/core/modules/social/contracts/smart-money.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useExplorerUrl } from "../../use-wallet-explorer.ts";
import { KitButton, KitButtonLink } from "../../kit/KitButton.tsx";
import { SkeletonBox, SkeletonRegion } from "../../Skeleton.tsx";
import { Seg } from "../../kit/Seg.tsx";
import { saleReplay } from "./sale-replay.ts";
import { usePnlCardImage, type CardImage } from "../profile/use-pnl-card-image.tsx";
import { PnlReplayArt, PnlReplayCard } from "../profile/PnlReplayCard.tsx";
import { canPlay, type PnlReplay } from "../profile/pnl-replay.ts";
import { confirmedNameQuery } from "./name-query";
import { SaleStoryContext, useTradeOwner, type CardOwner } from "./card-session";
import type { Player } from "./scores";
import styles from "./Leaderboard.module.css";

type Props = Readonly<{ p: CardOwner; t: SmartMoneyFill }>;
const formats = [{ value: "video", label: "Replay" }, { value: "png", label: "PNG" }] as const;

export function TradeCard({ p, t }: Props) {
  return p.wallet === null
    ? <Receipt p={p} t={t} label={"@" + p.callsign} shareUrl={"https://www.blast.fun/@" + encodeURIComponent(p.callsign)} />
    : <WalletCard p={p} t={t} />;
}

function WalletCard({ p, t }: { p: Player; t: SmartMoneyFill }) {
  const { label, resolving, shorten } = useCardIdentity(p.wallet, p.callsign);
  const txUrl = useExplorerUrl("tx", t.digest);
  return <Receipt p={p} t={t} label={shorten(label)} resolving={resolving} shareUrl={txUrl} />;
}

function useCardIdentity(wallet: string, callsignValue: string | null) {
  const lookup = useQuery(
    {
      ...confirmedNameQuery(wallet),
      // Export checks the current mapping even if the board has a cached label.
      refetchOnMount: "always",
      refetchOnWindowFocus: false,
    },
    useAppQueryClient(),
  );
  const resolving = lookup.isFetching;
  const name =
    lookup.fetchStatus === "idle" && lookup.isSuccess ? lookup.data : null;
  const callsign = callsignValue ? "@" + callsignValue : null;
  const label = callsign ?? name ?? shortAddress(wallet);
  const shorten = (name: string) =>
    name.length > 23 ? name.slice(0, 14) + "…" + name.slice(-7) : name;
  return { label, resolving, shorten };
}

function Receipt({ p, t, label, resolving, shareUrl }: Props & { label: string; resolving?: boolean; shareUrl: string | null }) {
  const owner = useTradeOwner(p, t);
  const attributed = p.wallet === null
    ? t.wallet === null && t.callsign === p.callsign
    : t.wallet === p.wallet;
  const readStory = useContext(SaleStoryContext);
  const story = useQuery({
    queryKey: queryKeys.profiles.saleStory(t.position),
    queryFn: ({ signal }) => readStory?.(t, signal) ?? null,
    enabled: !!readStory,
    // A sale's story never changes. One that was not there yet is asked for when the card opens again.
    staleTime: query => query.state.data ? Infinity : 0,
    retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
  }, useAppQueryClient());
  const [format, setFormat] = useState<"video" | "png">("video");
  const replay = useMemo(() => saleReplay({ p, t }, label, story.data ?? null), [p, t, label, story.data]);
  const loadingReplay = !!readStory && story.isPending;
  const pending = !!resolving || story.isFetching;
  const playable = !loadingReplay && canPlay(replay);
  const video = playable && format === "video";
  return <div className={styles.tradeCard}>
    {loadingReplay && <SkeletonRegion label="Loading replay">
      <SkeletonBox className={styles.formatSlot} />
    </SkeletonRegion>}
    {playable && <Seg fit aria-label="Card format" items={formats} value={format} onValueChange={setFormat} />}
    <div className={styles.artFit}>{video ? <PnlReplayCard replay={replay} /> : <PnlReplayArt replay={replay} progress={loadingReplay ? 0 : 1} />}</div>
    {story.isError && <KitButton size="sm" onClick={() => void story.refetch()}>Retry replay</KitButton>}
    {attributed && <ExportActions owner={!!owner} key={hashKey([owner, t.position, replay, pending])} initialReplay={replay} url={shareUrl}
      video={video} pending={pending} />}
  </div>;
}

function ExportActions({ owner, initialReplay, url, video, pending }: Readonly<{ owner: boolean; initialReplay: PnlReplay; url: string | null; video: boolean; pending: boolean }>) {
  // Keyed by the receipt contents. Equal board refreshes and format switches must keep both file URLs alive.
  const [replay] = useState(initialReplay);
  const [attempt, retry] = useState(0);
  const filename = "blast-trade-" + replay.callsign.replace(/[^a-z0-9_-]/gi, "_") + ".png";
  const output = usePnlCardImage(null, pending ? undefined : replay, String(attempt), filename);
  const download = video && (output.recording || output.video) ? output.video : output.image;
  const file = !pending && download ? download.file : null;
  return <>
    {output.stage}
    <div className={styles.exportActions}>
      <DownloadButton download={pending ? null : download} failed={output.failed} retry={() => retry(n => n + 1)} />
      {owner && <OwnerActions replay={replay} url={url} file={file} />}
    </div>
  </>;
}

function DownloadButton({ download, failed, retry }: Readonly<{ download: CardImage | null; failed: boolean; retry: () => void }>) {
  if (failed) return <KitButton onClick={retry}>Retry export</KitButton>;
  if (!download) return <KitButton variant="primary" aria-label="Download trade card" status="busy" disabled>Download</KitButton>;
  return <KitButtonLink variant="primary" prefetch={false} download={download.file.name} href={download.url}>
    {download.file.type === "video/mp4" ? "Download video" : "Download PNG"}
  </KitButtonLink>;
}

function OwnerActions({ replay, url, file }: Readonly<{ replay: PnlReplay; url: string | null; file: File | null }>) {
  const text = "$" + replay.coin!.symbol + " · " + replay.sale!.result + " realized PnL on Blast" + (replay.returnText ? " (" + replay.returnText + ")" : "");
  const post = () => {
    const params = new URLSearchParams({ text, url: url ?? "https://www.blast.fun/" });
    window.open("https://x.com/intent/post?" + params, "_blank", "noopener,noreferrer");
  };
  return <>
    <KitButton onClick={post}>Post on X</KitButton>
    {file && <ShareFile file={file} />}
  </>;
}

function ShareFile({ file }: Readonly<{ file: File }>) {
  const [error, setError] = useState(false);
  if (typeof navigator === "undefined" || !navigator.canShare?.({ files: [file] })) return null;
  return <>
    <KitButton className={styles.shareImage} onClick={() => {
      setError(false);
      void navigator.share({ files: [file] }).catch(reason => setError(reason.name !== "AbortError"));
    }}>Share</KitButton>
    {error && <span role="alert">Couldn’t share. Download the card instead.</span>}
  </>;
}
