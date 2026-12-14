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
import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";
import { Helmet } from "./art";
import type { SmartMoneyFill } from "@blast/core/modules/social/contracts/smart-money.ts";
import { money, type Player } from "./scores";

async function save(node: SVGSVGElement, signal: AbortSignal, share = false) {
  const image = new Image();
  image.src =
    "data:image/svg+xml;charset=utf-8," +
    encodeURIComponent(new XMLSerializer().serializeToString(node));
  await image.decode();
  if (signal.aborted) return;
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 840;
  canvas.getContext("2d")!.drawImage(image, 0, 0, 1200, 840);
  if (share) {
    const png = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(Error("PNG unavailable")))),
    );
    if (signal.aborted) return;
    const files = [new File([png], "blast-trade.png", { type: "image/png" })];
    if (navigator.canShare?.({ files })) {
      await navigator.share({ files });
      return;
    }
  }
  const a = document.createElement("a");
  a.download = "blast-trade.png";
  a.href = canvas.toDataURL();
  a.click();
}
export function TradeCard({ p, t }: { p: Player; t: SmartMoneyFill }) {
  const iconClip = useId(),
    shade = useId(),
    flash = useId();
  const logo = useCardLogo(t.icon);
  const ref = useRef<SVGSVGElement>(null);
  const owner = useTradeOwner(p, t);
  const { label, sublabel, resolving, shorten } = useCardIdentity(
    p.wallet,
    p.callsign,
  );
  const gain = Number(t.profitUsd) > 0;
  const paint = gain ? c.blastPink : brandPaint.phantom;
  const result = money(t.profitUsd);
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
            WALLET RANK #{p.rank.toString().padStart(2, "0")}
          </text>
          <svg
            x="228"
            y="63"
            width="158"
            height="134"
            transform="rotate(-6 307 130)"
          >
            <Helmet rank={p.rank} />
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
          <text
            x="20"
            y={sublabel ? 240 : 258}
            fontFamily="monospace"
            fontWeight={p.callsign ? "bold" : undefined}
            fontSize={label.length > 19 ? 12 : 14}
          >
            {shorten(label)}
          </text>
          {sublabel && (
            <text
              x="20"
              y="260"
              fontFamily="monospace"
              fontSize="12"
              fill={podiumPaint.muted}
            >
              {shorten(sublabel)}
            </text>
          )}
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
          key={[owner, p.wallet, t.position].join("/")}
          art={ref}
          t={t}
          resolving={resolving}
        />
      )}
    </div>
  );
}

function useCardIdentity(wallet: string, callsignValue: string | null) {
  const [identity, identify] = useState<{
    wallet: string;
    name: string | null;
  }>();
  useEffect(() => {
    let current = true;

    resolveCardName(wallet)
      .then((name) => {
        if (current) identify({ wallet: wallet, name });
      })
      .catch(() => {
        if (current) identify({ wallet: wallet, name: null });
      });
    return () => {
      current = false;
    };
  }, [wallet]);
  const resolving = identity?.wallet !== wallet;
  const name = resolving ? null : identity.name;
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

async function resolveCardName(wallet: string) {
  const { confirmedName } = await import("./names");
  return confirmedName(wallet);
}

function ExportActions({
  art,
  t,
  resolving,
}: {
  art: React.RefObject<SVGSVGElement | null>;
  t: SmartMoneyFill;
  resolving: boolean;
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
              save(art.current, grant.current.signal).catch(() => fail(true));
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
              url:
                explorerTransactionUrl("suivision", t.digest) ??
                "https://www.blast.fun/",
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
                save(art.current, grant.current.signal, true).catch((e) => {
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
