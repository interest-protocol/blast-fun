import styles from "./Leaderboard.module.css";
import { recent } from "./trade-cache";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  useLayoutEffect,
} from "react";
import Decimal from "decimal.js";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { shortAddress } from "@blast/core/web/format.ts";
import { useExplorerUrl } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { Tile } from "#web/components/blast-ui/kit/Tile";
import { KitButton } from "#web/components/blast-ui/kit/KitButton";
import {
  KitDialog,
  KitDialogHeader,
  KitDialogPopup,
  KitDialogTrigger,
} from "#web/components/blast-ui/kit/KitDialog";
import {
  KitSheet,
  KitSheetHeader,
  KitSheetPopup,
} from "#web/components/blast-ui/kit/KitSheet";
import {
  SkeletonRegion,
  SkeletonBox,
  SkeletonText,
} from "#web/components/blast-ui/Skeleton";
import { Ticker } from "#web/components/blast-ui/Ticker";
import { CopyControl } from "#web/components/blast-ui/kit/CopyControl";
import { ExternalIcon, XLogo } from "#web/components/blast-ui/Icons";
import { SplitBar } from "#web/components/blast-ui/SplitBar";
import { Seg } from "#web/components/blast-ui/kit/Seg";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { EmptyState } from "#web/components/blast-ui/EmptyState";
import { circulation, details, publicX } from "./feed";
import {
  sales,
  money,
  compactPnl,
  nameOf,
  isAccount,
  ownerId,
  type Owner,
} from "./scores";
import { Face } from "./Face";
import { TradeCard } from "./TradeCard";
import type {
  SmartMoneyFill as Fill,
  SmartMoneyPage,
} from "@blast/core/modules/social/contracts/smart-money.ts";

// An account shows the counts its two tabs list; a wallet its buys and sells.
function volumeOf(p: Owner) {
  const [up, down]: [number, number] = isAccount(p)
    ? [p.wins, p.losses]
    : [p.buys, p.sells];
  const plural = (n: number, one: string, many: string) =>
    n + " " + (n === 1 ? one : many);
  const share = Math.round((10000 * up) / Math.max(1, up + down));
  return isAccount(p)
    ? {
        up: plural(up, "win", "wins"),
        total: plural(up + down, "closed trade", "closed trades"),
        down: plural(down, "loss", "losses"),
        share,
        parts: ["Wins", "Losses"] as const,
      }
    : {
        up: plural(up, "buy", "buys"),
        total: plural(up + down, "trade", "trades"),
        down: plural(down, "sell", "sells"),
        share,
        parts: ["Buys", "Sells"] as const,
      };
}

// An account is named by its profile alone: never an address or its copy.
function OwnerName({ p, suiName }: { p: Owner; suiName?: string }) {
  if (isAccount(p))
    return (
      <div className={styles.ownerName}>
        <a
          href={"/@" + encodeURIComponent(p.callsign)}
          target="_blank"
          rel="noopener noreferrer"
        >
          {p.name}
        </a>
        {p.name !== "@" + p.callsign && (
          <span title={"@" + p.callsign}>@{p.callsign}</span>
        )}
      </div>
    );
  return (
    <>
      <div className={styles.ownerName}>
        {p.callsign && (
          <a
            href={"/@" + encodeURIComponent(p.callsign)}
            target="_blank"
            rel="noopener noreferrer"
          >
            @{p.callsign}
          </a>
        )}
        {!p.callsign && suiName && <span title={suiName}>{suiName}</span>}
        <strong title={p.wallet}>{shortAddress(p.wallet)}</strong>
      </div>
      <CopyControl
        size="avatar"
        aria-label="Copy wallet address"
        value={p.wallet}
      />
    </>
  );
}

function Trader({
  p,
  checkpoint,
  suiName,
}: {
  p: Owner;
  checkpoint: string;
  suiName?: string;
}) {
  const [handle, link] = useState<string>();
  const callsign = p.callsign;
  // A board refresh replaces p; only a new callsign or checkpoint asks again.
  useEffect(() => {
    const ctrl = new AbortController();

    publicX({ callsign }, ctrl.signal)
      .then((x) => {
        if (!ctrl.signal.aborted) link(x);
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [callsign, checkpoint]);
  const volume = volumeOf(p);
  return (
    <div className={styles.trader}>
      <div className={styles.owner}>
        {p.rank > 0 && <b className={styles.numRank}>#{p.rank}</b>}
        <Face callsign={p.callsign} avatarUrl={p.avatarUrl} />
        <OwnerName p={p} suiName={suiName} />
        {handle && (
          <a
            className={styles.x}
            target="_blank"
            rel="noopener noreferrer"
            href={"https://x.com/" + handle}
          >
            <XLogo />@{handle}
          </a>
        )}
      </div>
      <div className={styles.volume}>
        <div>
          <strong className={styles.gain}>{volume.up}</strong>
          <span className={styles.detailCount}>{volume.total}</span>
          <strong className={styles.loss}>{volume.down}</strong>
        </div>
        <SplitBar
          parts={[
            [volume.share, "up", volume.parts[0]],
            [10000 - volume.share, "down", volume.parts[1]],
          ]}
        />
      </div>
    </div>
  );
}
const capFormat = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 2,
});
function cap(
  total: string | null,
  atoms: string | null,
  supply: string | null,
) {
  if (!total || !atoms || !supply || Number(atoms) <= 0 || Number(supply) <= 0)
    return "—";
  const usd = new Decimal(total).times(supply).div(atoms);
  return "≈$" + capFormat.format(usd.toNumber());
}
const phoneQuery = "(max-width:760px)";
function subscribe(callback: () => void) {
  const phone = matchMedia(phoneQuery);
  phone.addEventListener("change", callback);
  return () => phone.removeEventListener("change", callback);
}
function TradeRow({
  p,
  t,
  checkpoint,
}: {
  p: Owner;
  t: Fill;
  checkpoint: string;
}) {
  const mobile = useSyncExternalStore(
    subscribe,
    () => matchMedia(phoneQuery).matches,
    () => false,
  );
  const Modal = mobile ? KitSheet : KitDialog;
  const [cardOpen, setCardOpen] = useState(false);
  const ref = useRef<HTMLElement>(null);
  const [supply, set] = useState<string | null>();
  useEffect(() => {
    let stale = false;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting || stale) return;
      observer.disconnect();
      circulation(t.coin).then((s) => {
        if (!stale) set(s);
      });
    });
    observer.observe(ref.current!);
    return () => {
      stale = true;
      observer.disconnect();
    };
  }, [t.coin, checkpoint]);
  const positive = Number(t.profitUsd) > 0;
  const url = useExplorerUrl("tx", t.digest);
  const sold = new Date(t.timestampMs);
  const coin = coinPagePath(t.coin);
  const date = sold.toLocaleDateString("en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  const pct = t.returnPct
    ? (positive ? "+" : "") +
      Number(t.returnPct).toLocaleString("en-US", {
        maximumFractionDigits: 2,
      }) +
      "%"
    : "";
  return (
    <article
      ref={ref}
      className={styles.trade}
      aria-label={"$" + t.symbol + " sale"}
    >
      <div className={styles.coinCell}>
        <a
          title={"$" + t.symbol}
          href={coin}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={"Open " + t.symbol + " on Blast"}
        >
          <Tile
            symbol={t.symbol}
            toneKey={t.coin}
            src={t.icon}
            size="lg"
            decorative
          />
          <span>
            <b>
              <Ticker symbol={t.symbol} />
            </b>
            <small>{shortAddress(t.coin.split("::")[0]!, 5, 3)}</small>
          </span>
        </a>
        <CopyControl
          size="tile"
          done="Coin type copied"
          aria-label={"Copy " + t.symbol + " coin type"}
          value={t.coin}
        />
      </div>
      <a
        className={styles.saleTime}
        href={url ?? undefined}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={"View " + t.symbol + " sale on " + date}
      >
        <time dateTime={sold.toISOString()}>
          {date} <small>{sold.toISOString().slice(11, 16)} UTC</small>
        </time>
        <ExternalIcon />
      </a>
      <div className={styles.entryCost}>
        <span>Avg. entry MC</span>
        <strong title="Estimated market cap using current circulating supply">
          {supply === undefined ? (
            <SkeletonText>$00.00K</SkeletonText>
          ) : (
            cap(t.costUsd, t.amount, supply)
          )}
        </strong>
        <small title={money(t.costUsd, false)}>
          Cost {compactPnl(t.costUsd, false)}
        </small>
      </div>
      <div className={styles.exitValue}>
        <span>Exit MC</span>
        <strong title="Estimated market cap using current circulating supply">
          {supply === undefined ? (
            <SkeletonText>$00.00K</SkeletonText>
          ) : (
            cap(t.usd, t.amount, supply)
          )}
        </strong>
        <small title={money(t.usd, false)}>
          Sold {compactPnl(t.usd, false)}
        </small>
      </div>
      <div
        className={styles.pnl + " " + (positive ? styles.gain : styles.loss)}
      >
        <strong title={money(t.profitUsd)}>{compactPnl(t.profitUsd)}</strong>
        <b>{pct}</b>
      </div>
      <div className={styles.cardAction}>
        <Modal open={cardOpen} onOpenChange={setCardOpen}>
          <KitDialogTrigger
            render={
              <KitButton
                className={toolbar.action}
                aria-label={"Open " + t.symbol + " trade card"}
              />
            }
          >
            <svg
              aria-hidden="true"
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
            >
              <rect x="6" y="3" width="15" height="18" rx="3" />
              <path d="M3 7v12a3 3 0 0 0 3 3h11M9 15l3-4 3 2 3-4" />
            </svg>
            Card
          </KitDialogTrigger>
          {mobile ? (
            <KitSheetPopup className={styles.sharePopup}>
              <KitSheetHeader title="Trade card" />
              <TradeCard p={p} t={t} />
            </KitSheetPopup>
          ) : (
            <KitDialogPopup className={styles.sharePopup} wide>
              <KitDialogHeader title="Trade card" />
              <TradeCard p={p} t={t} />
            </KitDialogPopup>
          )}
        </Modal>
      </div>
    </article>
  );
}
function Placeholders({ count }: { count: number }) {
  return (
    <SkeletonRegion label="Loading trades">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className={styles.trade + " " + styles.placeholder}>
          <div className={styles.coinCell}>
            <SkeletonBox className={styles.coinGhost} />
            <div className={styles.ghostPair}>
              <SkeletonText>$BLAST</SkeletonText>
              <SkeletonText>0x123…abc</SkeletonText>
            </div>
          </div>
          {["saleTime", "entryCost", "exitValue", "pnl"].map((k) => (
            <div key={k} className={styles[k]}>
              {k === "entryCost" || k === "exitValue" ? (
                <span>
                  <SkeletonText>Entry MC</SkeletonText>
                </span>
              ) : null}
              <strong>
                <SkeletonText>$000.00</SkeletonText>
              </strong>
              <small>
                <SkeletonText>00.00%</SkeletonText>
              </small>
            </div>
          ))}
          <div className={styles.cardAction}>
            <SkeletonBox className={styles.cardGhost} />
          </div>
        </div>
      ))}
    </SkeletonRegion>
  );
}
// Hide a wallet's profile attribution until its public history confirms it
// can still be shown. An account is named by its own published identity.
function traderIdentity(
  p: Owner,
  suiName: string | undefined,
  page: SmartMoneyPage | undefined,
): { p: Owner; suiName?: string } {
  if (isAccount(p)) return { p, suiName: undefined };
  return page
    ? { p, suiName }
    : { p: { ...p, callsign: null, avatarUrl: null }, suiName: undefined };
}

type Kind = "wins" | "losses";
/**
 * Appends an older page without repeating a trade. A repeated cursor, or a page
 * with nothing new (a cycle), ends the history rather than loading forever.
 */
function appendOlder(
  page: Pick<SmartMoneyPage, "next" | "trades">,
  next: Pick<SmartMoneyPage, "next" | "trades">,
) {
  const seen = new Set(page.trades.map((t) => t.position));
  const fresh = next.trades.filter((t) => !seen.has(t.position));
  return {
    next: next.next === page.next || !fresh.length ? null : next.next,
    trades: [...page.trades, ...fresh],
  };
}

export function History({
  p,
  suiName,
  checkpoint,
  initial,
  onWithdrawn,
}: {
  p: Owner;
  suiName?: string;
  checkpoint: string;
  /** Pages already read, such as the account's first page of wins. */
  initial?: Partial<Record<Kind, SmartMoneyPage>>;
  onWithdrawn?: () => void;
}) {
  const [filter, choose] = useState<Kind>("wins");
  const [data, set] = useState<Partial<Record<Kind, SmartMoneyPage>>>(() => ({
    wins: initial?.wins ?? recent(p, "wins"),
    losses: initial?.losses ?? recent(p, "losses"),
  }));
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  const [more, setMore] = useState<"ready" | "loading" | "failed">("ready");
  const page = data[filter];
  const trader = traderIdentity(p, suiName, page);
  const total = filter === "wins" ? p.wins : p.losses;
  const rows = Math.min(2, Math.max(1, p.wins, p.losses));
  const fills = sales(page?.trades ?? [], filter);
  const pending = useRef<AbortController | null>(null);
  const list = useRef<HTMLDivElement>(null);

  // Keep the open sales snapshot on screen while the ranking changes. Apply
  // a newer set explicitly so a pending card or a scrolled sale stays put.
  const version = [p.wins, p.losses, p.realizedUsd].join("/");
  const [seen, mark] = useState(version);
  const anchor = useRef<{ node: Element; offset: number } | null>(null);
  useLayoutEffect(() => {
    if (anchor.current && list.current && anchor.current.node.isConnected) {
      list.current.scrollTop +=
        anchor.current.node.getBoundingClientRect().top - anchor.current.offset;
    }
    anchor.current = null;
  }, [page]);

  useEffect(() => {
    const ctrl = new AbortController();

    if (!page && total)
      details(p, filter, ctrl.signal)
        .then((result) => {
          if (ctrl.signal.aborted) return;
          if (!result.wallets.length) return onWithdrawn?.();
          set((prev) => ({ ...prev, [filter]: result }));
        })
        .catch(() => {
          if (!ctrl.signal.aborted) fail(true);
        });
    return () => ctrl.abort();
  }, [p, filter, attempt, page, total, onWithdrawn]);
  // Background ranking updates replace p without changing the open history.
  useEffect(() => () => pending.current?.abort(), [filter, attempt]);
  async function older() {
    if (!page?.next || more === "loading") return;
    const ctrl = new AbortController();
    pending.current = ctrl;
    setMore("loading");
    try {
      const next = await details(p, filter, ctrl.signal, page.next);
      if (!ctrl.signal.aborted) {
        if (!next.wallets.length) {
          set({});
          onWithdrawn?.();
          return;
        }
        const box = list.current;
        const visible =
          box &&
          Array.from(box.querySelectorAll("article")).find(
            (n) =>
              n.getBoundingClientRect().bottom >
              box.getBoundingClientRect().top,
          );
        if (visible)
          anchor.current = {
            node: visible,
            offset: visible.getBoundingClientRect().top,
          };
        set((prev) => ({
          ...prev,
          [filter]: {
            ...next,
            ...appendOlder(page, next),
          },
        }));
        setMore("ready");
      }
    } catch {
      if (!ctrl.signal.aborted) setMore("failed");
    }
  }
  return (
    <section
      className={styles.detail}
      aria-label={"Trades by " + nameOf(trader.p, trader.suiName)}
    >
      <Trader
        key={trader.p.callsign ?? ownerId(p)}
        {...trader}
        checkpoint={checkpoint}
      />
      <div className={styles.tradeTools}>
        <h2>{outcomeTitle(filter, !!page?.next)}</h2>
        <Seg
          size="lg"
          className={toolbar.control}
          aria-label="Trade outcome"
          items={[
            { value: "wins", label: "Wins" },
            { value: "losses", label: "Losses" },
          ]}
          value={filter}
          onValueChange={(v) => {
            if (v !== filter) {
              setMore("ready");
              choose(v);
              fail(false);
              list.current?.scrollTo({ top: 0 });
            }
          }}
        />
      </div>
      <div className={styles.columns} aria-hidden="true">
        <span>Coin</span>
        <span>Sold on</span>
        <span>Avg. entry MC</span>
        <span>Exit MC</span>
        <span>Realized PnL</span>
      </div>
      <div className={styles.results} ref={list} data-rows={rows}>
        {failed ? (
          <EmptyState
            title="Can’t load trades"
            compact
            action={
              <KitButton
                onClick={() => {
                  fail(false);
                  retry((i) => i + 1);
                }}
              >
                Try again
              </KitButton>
            }
          />
        ) : !page && total ? (
          <Placeholders count={rows} />
        ) : !fills.length ? (
          <div className={styles.none}>
            <EmptyState compact title={"No " + filter} />
          </div>
        ) : (
          <div key={filter}>
            {fills.map((t) => (
              <TradeRow key={t.position} {...{ t, p, checkpoint }} />
            ))}
            {page?.next && <OlderTrades more={more} older={older} />}
          </div>
        )}
      </div>
      {seen !== version && (
        <div className={styles.basis}>
          <KitButton
            size="sm"
            onClick={() => {
              setMore("ready");
              fail(false);
              mark(version);
              set({});
              retry((n) => n + 1);
            }}
          >
            Refresh trades
          </KitButton>
        </div>
      )}
    </section>
  );
}

function outcomeTitle(filter: Kind, more: boolean) {
  if (more) return filter === "wins" ? "Recent wins" : "Recent losses";
  return filter === "wins" ? "Top wins" : "Largest losses";
}

function OlderTrades({
  more,
  older,
}: {
  more: "loading" | "ready" | "failed";
  older: () => void;
}) {
  return (
    <KitButton block size="lg" disabled={more === "loading"} onClick={older}>
      {more === "loading" ? (
        <SkeletonText>Load older trades</SkeletonText>
      ) : more === "failed" ? (
        "Retry older trades"
      ) : (
        "Load older trades"
      )}
    </KitButton>
  );
}
