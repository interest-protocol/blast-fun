"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { shortAddress } from "@blast/core/web/format.ts";
import type { SmartMoneyFill } from "@blast/core/modules/social/contracts/smart-money.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useExplorerUrl } from "../../use-wallet-explorer.ts";
import { KitButton } from "../../kit/KitButton.tsx";
import { Seg } from "../../kit/Seg.tsx";
import { saleHour, saleHourEnd } from "../../../social/profile/sale-hour.ts";
import { usePnlCardImage } from "../../../social/profile/use-pnl-card-image.tsx";
import { PnlReplayArt, PnlReplayCard } from "../profile/PnlReplayCard.tsx";
import { canPlay, type PnlReplay } from "../profile/pnl-replay.ts";
import type { SalePoint } from "../profile/sale-trace.ts";
import { confirmedNameQuery } from "./name-query";
import { useTradeOwner } from "./card-session";
import { SCORE_LABEL, compactPnl, isAccount, money, type Owner, type Player } from "./scores";
import styles from "./Leaderboard.module.css";

type Props = Readonly<{ p: Owner; t: SmartMoneyFill }>;
const formats = [{ value: "video", label: "Replay" }, { value: "png", label: "PNG" }] as const;

export function TradeCard({ p, t }: Props) {
  return isAccount(p)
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


/** The receipt keeps the exact realized outcome. Only observed pre-sale prices move. */
export function saleReplay({ p, t }: Props, label: string, points: readonly SalePoint[] | null): PnlReplay {
  const start = saleHourEnd(t.timestampMs) - 3_600_000;
  const line = (points ?? []).map(point => ({
    at: start + (point.minute + 1) * 60_000, value: Number(point.close), pnl: Number(t.profitUsd), pct: null,
  }));
  const result = money(t.profitUsd);
  const board = isAccount(p) && p.pnlUsd != null ? SCORE_LABEL + " " + compactPnl(p.pnlUsd) : undefined;
  const description = [label, board, "$" + t.symbol + " realized PnL " + result].filter(Boolean).join(", ");
  const rank = p.rank > 0 ? "RANK #" + String(p.rank).padStart(2, "0") : "Sold";
  return {
    kind: "sale", callsign: p.callsign ?? label, avatar: p.avatarUrl, status: rank,
    sale: { identity: label, result, description, cost: Number(t.costUsd), proceeds: Number(t.usd) },
    coin: { symbol: t.symbol, icon: t.icon }, line, marks: [], endMs: t.timestampMs,
    total: t.profitUsd!, returnText: t.returnPct == null ? null : (Number(t.returnPct) > 0 ? "+" : "") + Number(t.returnPct).toFixed(2) + "%",
    note: [line.length ? "Price · 1h" : null, board].filter(Boolean).join(" · "),
    facts: [["Cost", money(t.costUsd, false)], ["Sold", money(t.usd, false)], ["Realized", result]],
  };
}

function Receipt({ p, t, label, resolving, shareUrl }: Props & { label: string; resolving?: boolean; shareUrl: string | null }) {
  const owner = useTradeOwner(p, t);
  const end = saleHourEnd(t.timestampMs);
  const history = useQuery({
    queryKey: queryKeys.profiles.saleHour(t.coin, end),
    queryFn: ({ signal }) => saleHour(t.coin, end, signal),
    staleTime: Infinity, retry: false, refetchOnWindowFocus: false,
  }, useAppQueryClient());
  const [format, setFormat] = useState<"video" | "png">("video");
  const replay = useMemo(() => saleReplay({ p, t }, label, history.data ?? null), [p, t, label, history.data]);
  const playable = !history.isPending && canPlay(replay);
  const video = playable && format === "video";
  return <div className={styles.tradeCard}>
    {playable && <Seg fit aria-label="Card format" items={formats} value={format} onValueChange={setFormat} />}
    <div className={styles.artFit}>{video ? <PnlReplayCard replay={replay} /> : <PnlReplayArt replay={replay} progress={1} />}</div>
    {history.isFetching && <span role="status">Loading replay…</span>}
    {history.isError && <KitButton size="sm" onClick={() => void history.refetch()}>Retry replay</KitButton>}
    {owner && <ExportActions key={[owner, label, t.position, replay.note, replay.avatar, resolving, history.dataUpdatedAt].join("/")} replay={replay} url={shareUrl}
      video={video} pending={!!resolving || history.isFetching} />}
  </div>;
}

function ExportActions({ replay, url, video, pending }: Readonly<{ replay: PnlReplay; url: string | null; video: boolean; pending: boolean }>) {
  const [attempt, retry] = useState(0);
  const [error, setError] = useState(false);
  const output = usePnlCardImage(null, pending ? undefined : replay, String(attempt), "blast-trade.png");
  const download = video && (output.recording || output.video) ? output.video : output.image;
  const file = !pending && download ? download.file : null;
  const text = "$" + replay.coin!.symbol + " · " + replay.sale!.result + " realized PnL on Blast" + (replay.returnText ? " (" + replay.returnText + ")" : "");
  const post = () => {
    const params = new URLSearchParams({ text, url: url ?? "https://www.blast.fun/" });
    window.open("https://x.com/intent/post?" + params, "_blank", "noopener,noreferrer");
  };
  return <>
    {output.stage}
    <div className={styles.exportActions}>
      {output.failed ? <KitButton onClick={() => retry(n => n + 1)}>Retry export</KitButton> :
        <KitButton variant="primary" aria-label="Download trade card" status={file ? "idle" : "busy"} disabled={!file} onClick={() => {
          if (!download || !file) return;
          const link = document.createElement("a");
          link.href = download.url;
          link.download = file.name;
          link.click();
        }}>{file ? file.type === "video/mp4" ? "Download video" : "Download PNG" : "Download"}</KitButton>}
      <KitButton onClick={post}>Post on X</KitButton>
      {file && navigator.canShare?.({ files: [file] }) && <KitButton className={styles.shareImage} onClick={() => {
        setError(false);
        void navigator.share({ files: [file] }).catch(reason => setError(reason.name !== "AbortError"));
      }}>Share</KitButton>}
    </div>
    {error && <span role="alert">Couldn’t share. Download the card instead.</span>}
  </>;
}
