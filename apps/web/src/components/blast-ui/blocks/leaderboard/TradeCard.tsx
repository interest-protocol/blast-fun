import { saveCard } from "../../save-card.ts";
import { useQuery } from "@tanstack/react-query";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { confirmedNameQuery } from "./name-query";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import styles from "./Leaderboard.module.css";
import { useTradeOwner } from "./card-session";
import { ShareIcon } from "#web/components/blast-ui/blocks/home/posts/post-icons";
import { useRef, useState, useEffect, useId, useLayoutEffect } from "react";
import { KitButton } from "#web/components/blast-ui/kit/KitButton";
import { HelmetMark, XLogo } from "#web/components/blast-ui/Icons";
import {
  artworkColors as c,
  brandPaint,
  podiumPaint,
} from "#web/components/blast-ui/artwork-colors";
import { shortAddress } from "@blast/core/web/format.ts";
import { useExplorerUrl } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { Helmet } from "./art";
import type { SmartMoneyFill } from "@blast/core/modules/social/contracts/smart-money.ts";
import {
  SCORE_LABEL,
  compactPnl,
  isAccount,
  money,
  type AccountPlayer,
  type Owner,
  type Player,
} from "./scores";

/** The card's rank line (none for an unranked account) and the helmet it wears (a generic one then). */
function cardRank(rank: number): { label: string | null; helmet: number } {
  if (rank > 0) return { label: "RANK #" + rank.toString().padStart(2, "0"), helmet: rank };
  return { label: null, helmet: 4 };
}

/** A sale as a shareable card, named by its wallet or by its account. */
export function TradeCard({ p, t }: { p: Owner; t: SmartMoneyFill }) {
  // Separate components, so an account's card never mounts a SuiNS lookup.
  return isAccount(p) ? <AccountCard p={p} t={t} /> : <WalletCard p={p} t={t} />;
}

function WalletCard({ p, t }: { p: Player; t: SmartMoneyFill }) {
  const owner = useTradeOwner(p, t);
  const { label, sublabel, resolving, shorten } = useCardIdentity(
    p.wallet,
    p.callsign,
  );
  const txUrl = useExplorerUrl("tx", t.digest);
  return (
    <CardFace
      t={t}
      rank={p.rank}
      label={label}
      sublabel={sublabel}
      fit={shorten}
      bold={!!p.callsign}
      owner={owner}
      exportKey={[owner, p.wallet, t.position].join("/")}
      resolving={resolving}
      shareUrl={txUrl}
    />
  );
}

// Named by its callsign alone: no address and no SuiNS name, ever.
function AccountCard({ p, t }: { p: AccountPlayer; t: SmartMoneyFill }) {
  const owner = useTradeOwner(p, t);
  return (
    <CardFace
      t={t}
      rank={p.rank}
      label={"@" + p.callsign}
      sublabel={
        p.pnlUsd == null ? null : SCORE_LABEL + " " + compactPnl(p.pnlUsd)
      }
      fit={whole}
      bold
      owner={owner}
      exportKey={[owner, "@" + p.callsign, t.position].join("/")}
      resolving={false}
      shareUrl={"https://www.blast.fun/@" + encodeURIComponent(p.callsign)}
    />
  );
}

// A callsign and the board figure always fit the card's line.
const whole = (text: string) => text;

/** Who made the trade, at the card's foot. */
function CardOwner({
  label,
  sublabel,
  fit,
  bold,
}: {
  label: string;
  sublabel: string | null;
  fit: (text: string) => string;
  bold: boolean;
}) {
  return (
    <>
      <text
        x="20"
        y={sublabel ? 240 : 258}
        fontFamily="monospace"
        fontWeight={bold ? "bold" : undefined}
        fontSize={label.length > 19 ? 12 : 14}
      >
        {fit(label)}
      </text>
      {sublabel && (
        <text
          x="20"
          y="260"
          fontFamily="monospace"
          fontSize="12"
          fill={podiumPaint.muted}
        >
          {fit(sublabel)}
        </text>
      )}
    </>
  );
}

function CardFace({
  t,
  rank,
  label,
  sublabel,
  fit,
  bold,
  owner,
  exportKey,
  resolving,
  shareUrl,
}: {
  t: SmartMoneyFill;
  rank: number;
  label: string;
  sublabel: string | null;
  fit: (text: string) => string;
  bold: boolean;
  owner: string | null;
  exportKey: string;
  resolving: boolean;
  shareUrl: string | null;
}) {
  const iconClip = useId(),
    shade = useId(),
    flash = useId();
  const logo = useCardLogo(t.icon);
  const ref = useRef<SVGSVGElement>(null);
  const gain = Number(t.profitUsd) > 0;
  const paint = gain ? c.blastPink : brandPaint.phantom;
  const result = money(t.profitUsd);
  const ranked = cardRank(rank);
  return (
    <div className={styles.tradeCard}>
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 400 280"
        width="400"
        height="280"
        role="img"
        aria-label={[
          label,
          sublabel,
          "$" + t.symbol + " realized PnL " + result,
        ]
          .filter(Boolean)
          .join(", ")}
        ref={ref}
      >
        <defs>
          <clipPath id={iconClip}>
            <circle cx="36" cy="79" r="16" />
          </clipPath>
          <radialGradient id={flash} cx=".78" cy=".45" r=".67">
            <stop stopColor={paint} />
            <stop
              offset=".62"
              stopColor={gain ? podiumPaint.win : podiumPaint.loss}
            />
            <stop offset="1" stopColor={podiumPaint.horizon} />
          </radialGradient>
          <linearGradient id={shade} x2="0" y2="1">
            <stop stopColor={podiumPaint.shade} stopOpacity=".94" />
            <stop offset=".4" stopColor={podiumPaint.shade} stopOpacity="0" />
            <stop offset=".52" stopColor={podiumPaint.shade} stopOpacity="0" />
            <stop offset=".95" stopColor={podiumPaint.shade} />
          </linearGradient>
        </defs>
        <g fill={c.white} fontFamily="Arial,sans-serif">
          <rect width="400" height="280" fill={"url(#" + flash + ")"} />
          {Array.from({ length: 28 }, (_, i) => (
            <path
              key={i}
              d="M312 126l-16-400h32Z"
              fill={paint}
              opacity=".16"
              transform={"rotate(" + i * (360 / 28) + " 312 126)"}
            />
          ))}
          <rect width="400" height="280" fill={"url(#" + shade + ")"} />
          <path
            fill={c.white}
            d="M247 82l2 6 6 2-6 2-2 6-2-6-6-2 6-2ZM356 195l1.5 5 5 1.5-5 1.5-1.5 5-1.5-5-5-1.5 5-1.5Z"
          />
          <svg x="20" y="16" width="28" height="20">
            <HelmetMark />
          </svg>
          <text x="54" y="32" fontWeight="900" fontSize="17">
            BLAST.FUN
          </text>
          <text
            x="380"
            y="31"
            textAnchor="end"
            fontFamily="monospace"
            fontSize="13"
          >
            {ranked.label}
          </text>
          <svg
            x="228"
            y="63"
            width="158"
            height="134"
            transform="rotate(-6 307 130)"
          >
            <Helmet rank={ranked.helmet} />
          </svg>
          {logo && (
            <image
              clipPath={"url(#" + iconClip + ")"}
              href={logo}
              x="20"
              y="63"
              width="32"
              height="32"
            />
          )}
          <text
            x={logo ? "60" : "20"}
            y="88"
            fontSize={Math.min(26, (logo ? 220 : 280) / (1 + t.symbol.length))}
            fontWeight="bold"
          >
            {"$" + t.symbol}
          </text>
          <text
            x="18"
            y="143"
            fontSize={Math.min(49, 370 / result.length)}
            fontWeight="900"
            letterSpacing="-2"
            fill={gain ? podiumPaint.positive : podiumPaint.negative}
          >
            {result}
          </text>
          <text x="20" y="174" fontWeight="bold" fontSize="15">
            Realized PnL
            {t.returnPct
              ? "  /  " +
                (gain ? "+" : "") +
                Number(t.returnPct).toLocaleString("en-US", {
                  maximumFractionDigits: 2,
                }) +
                "%"
              : ""}
          </text>
          <text x="20" y="200" fill={podiumPaint.muted} fontSize="14">
            Cost {money(t.costUsd, false)} → Sold {money(t.usd, false)}
          </text>
          <CardOwner {...{ label, sublabel, fit, bold }} />
          <text
            x="380"
            y="258"
            textAnchor="end"
            fontFamily="monospace"
            fontSize="14"
          >
            {new Date(t.timestampMs).toISOString().slice(0, 10)} UTC
          </text>
        </g>
      </svg>
      {owner && (
        <ExportActions
          key={exportKey}
          art={ref}
          t={t}
          resolving={resolving}
          shareUrl={shareUrl}
        />
      )}
    </div>
  );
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
  const sublabel = callsign && name ? name : null;
  const shorten = (name: string) =>
    name.length > 23 ? name.slice(0, 14) + "…" + name.slice(-7) : name;
  return { label, sublabel, resolving, shorten };
}

function useCardLogo(icon: SmartMoneyFill["icon"]) {
  // The row has already loaded inline icons. Keep the symbol in its final
  // position from the first paint while preparing a raster for PNG export.
  const [logo, paintLogo] = useState<string | undefined>(() =>
    icon?.startsWith("data:image/") ? icon : undefined,
  );
  useEffect(() => {
    if (
      !icon ||
      !/^data:image\/|^https:\/\/(h4swpwiztxadr5wd|p7ns5xeckaua4oov)\.public\.blob\.vercel-storage\.com\//.test(
        icon,
      )
    )
      return;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 120;
        canvas.getContext("2d")?.drawImage(img, 0, 0, 120, 120);
        paintLogo(canvas.toDataURL());
      } catch {
        /* The symbol remains if artwork can't be embedded. */
      }
    };
    img.src = icon;
    return () => {
      img.onload = null;
    };
  }, [icon]);

  return logo;
}

function supportsImageShare() {
  return (
    navigator.canShare?.({
      files: [new File([""], "blast-trade.png", { type: "image/png" })],
    }) ?? false
  );
}

function ExportActions({
  art,
  t,
  resolving,
  shareUrl,
}: {
  art: React.RefObject<SVGSVGElement | null>;
  t: SmartMoneyFill;
  resolving: boolean;
  /** The wallet's transaction, or the account's profile, which shows no address. */
  shareUrl: string | null;
}) {
  const canShare = useHydrated() && supportsImageShare();
  const [failed, fail] = useState(false);
  const result = money(t.profitUsd);
  const gain = Number(t.profitUsd) > 0;
  const grant = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const permission = new AbortController();
    grant.current = permission;
    return () => {
      permission.abort();
      grant.current = null;
    };
  }, []);

  return (
    <>
      <div className={styles.exportActions}>
        <KitButton
          status={resolving ? "busy" : "idle"}
          variant="primary"
          size="lg"
          block
          icon={
            <svg
              className="k-ico"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" />
            </svg>
          }
          onClick={() => {
            fail(false);
            if (art.current && grant.current)
              saveCard(art.current, "blast-trade.png", grant.current.signal).catch(() => fail(true));
          }}
        >
          Download
        </KitButton>
        <KitButton
          size="lg"
          block
          icon={<XLogo />}
          onClick={() => {
            if (!grant.current) return;
            const params = new URLSearchParams({
              text:
                "$" +
                t.symbol +
                " · " +
                result +
                " realized PnL on Blast " +
                (t.returnPct
                  ? "(" +
                    (gain ? "+" : "") +
                    Number(t.returnPct).toFixed(2) +
                    "%)"
                  : ""),
              url: shareUrl ?? "https://www.blast.fun/",
            });
            window.open(
              "https://x.com/intent/post?" + params,
              "_blank",
              "noopener,noreferrer",
            );
          }}
        >
          Post on X
        </KitButton>
        {canShare && (
          <KitButton
            size="lg"
            block
            status={resolving ? "busy" : "idle"}
            variant="text"
            className={styles.shareImage}
            icon={<ShareIcon className="k-ico" form="phone" />}
            onClick={() => {
              fail(false);
              if (art.current && grant.current)
                saveCard(art.current, "blast-trade.png", grant.current.signal, true).catch((e) => {
                  if (e.name !== "AbortError") fail(true);
                });
            }}
          >
            Share image
          </KitButton>
        )}
      </div>
      {failed && <span role="alert">Couldn’t save the image. Try again.</span>}
    </>
  );
}
