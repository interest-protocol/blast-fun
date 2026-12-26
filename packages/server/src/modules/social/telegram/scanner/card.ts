import { formatVestingAmount } from "@blast/core/modules/vesting/model.ts";
import type { Claimed } from "./fees.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import type { ScannerMarket } from "./market.ts";

const compact = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumSignificantDigits: 3,
});
const count = new Intl.NumberFormat("en-US");
const price = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 5 });
const change = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 2,
  signDisplay: "exceptZero",
});

function dollars(value: string | null) {
  return value == null ? null : "$" + compact.format(Number(value));
}

function age(ms: number) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "just now";
  const [amount, unit] =
    minutes < 60
      ? ([minutes, "minute"] as const)
      : minutes < 1440
        ? ([Math.floor(minutes / 60), "hour"] as const)
        : minutes < 10080
          ? ([Math.floor(minutes / 1440), "day"] as const)
          : ([Math.floor(minutes / 10080), "week"] as const);
  return amount + " " + unit + (amount === 1 ? "" : "s") + " ago";
}

export type Signals = {
  quantum: boolean | null;
  previous?: number | null;
  graduated?: number | null;
  bought: boolean | null;
  sold: boolean | null;
  /** The wallet that launched the coin sold it and is not its Dev now. */
  launcherSold?: boolean;
  holding: string | null;
};

function answer(value: boolean | null | undefined) {
  return value == null ? "Unknown" : value ? "Yes" : "No";
}

export function displayPrice(usd: string) {
  return "$" + price.format(Number(usd));
}

export function symbolOf(coin: ScannerMarket) {
  return label(coin.symbol, 18) || coin.type.split("::")[2]!.slice(0, 18);
}

// No links, mentions, control characters or formatting from untrusted coin metadata.
export function label(value: string, limit: number) {
  return Array.from(value.replace(/[^\p{L}\p{N} _-]/gu, "").trim())
    .slice(0, limit)
    .join("");
}

function stageOf(curve: ScannerMarket["curve"]) {
  return curve?.lifecycle === "live"
    ? curve.progress_bps === null
      ? "Bonding"
      : "Bonding " + Math.floor(curve.progress_bps / 100) + "%"
    : curve?.lifecycle === "migration_ready"
      ? "Migration ready"
      : "Graduated";
}

export function metrics({ market, dex, holders }: ScannerMarket) {
  const day = market.windows["24h"];
  const volume = dex
    ? dex.volume.usd
    : Number(day.bought_usd) + Number(day.sold_usd);
  const partial = dex
    ? !dex.volume.usd_complete
    : day.unpriced_buys + day.unpriced_sells > 0;
  const show = volume !== null && (!partial || Number(volume) > 0);
  return {
    cap: dollars(market.market_cap_usd),
    volume: show ? "$" + compact.format(Number(volume)) : null,
    volumeLabel: partial
      ? "24h priced vol"
      : dex
        ? "24h volume"
        : "24h tracked vol",
    holders: holders === null ? null : count.format(Number(holders)),
  };
}

function claimedText(coin: ScannerMarket, claims: Claimed) {
  const { market } = coin;
  const unit = (amount: bigint, decimals: number, symbol: string) => {
    const n = Number(formatVestingAmount(amount, decimals));
    return compact.format(n) + " " + symbol;
  };
  return (
    [
      claims.quote > 0n
        ? unit(
            claims.quote,
            market.quote.decimals,
            label(market.quote.symbol, 10),
          )
        : null,
      claims.meme > 0n
        ? unit(claims.meme, market.decimals, symbolOf(coin))
        : null,
    ]
      .filter(Boolean)
      .join(" + ") || "None"
  );
}

const row = (...parts: (string | null | undefined)[]) =>
  parts.filter(Boolean).join(" · ");

function identity(coin: ScannerMarket, signals?: Signals) {
  const { launched, verified, curve, market } = coin;
  const ticker = symbolOf(coin);
  const title = label(coin.name, 20);
  const liquidity = dollars(market.liquidity_usd);
  const quantum =
    signals?.quantum == null
      ? "PQ unknown"
      : signals.quantum
        ? "⚛️ Post-Quantum"
        : "🔹 Standard";
  const since =
    launched && Number(launched) <= market.clock_ms
      ? age(market.clock_ms - Number(launched))
      : null;
  return [
    row(
      "<b>$" +
        ticker +
        "</b>" +
        (title && title !== ticker ? "  " + title : ""),
      verified ? "✓ Verified" : null,
    ),
    row(
      curve?.lifecycle === "live" || curve?.lifecycle === "migration_ready"
        ? stageOf(curve)
        : "🎓 " + stageOf(curve),
      since,
    ),
    row(quantum, liquidity ? "Liq " + liquidity : null),
  ];
}

function marketText(coin: ScannerMarket) {
  const { cap, holders, volume, volumeLabel } = metrics(coin);
  return [
    row(
      coin.market.price_usd &&
        "Price <b>" + displayPrice(coin.market.price_usd) + "</b>",
      cap && "Cap <b>" + cap + "</b>",
    ),
    row(holders && holders + " holders", volume && volumeLabel + " " + volume),
  ];
}

function trading({ market, dex }: ScannerMarket, withChart: boolean) {
  const sides = dex?.swaps.sides;
  const trades = sides ?? market.windows["24h"];
  const moves = (["5m", "1h", "24h"] as const).flatMap((window) => {
    const bps = market.windows[window].change_bps;
    return bps == null ? [] : [window + " " + change.format(bps / 100) + "%"];
  });
  return [
    moves.length ? row(...moves.slice(0, withChart ? 2 : 3)) : null,
    row(
      "<b>" + (dex && !sides ? "24h*" : "24h") + "</b>",
      "🟢 " + compact.format(trades.buys) + " buys",
      "🔴 " + compact.format(trades.sells) + " sells",
    ),
    dex && !sides ? "<i>*Tracked trades only</i>" : null,
  ];
}

function developer(signals?: Signals) {
  const previous = signals?.previous;
  const history =
    previous == null
      ? null
      : row(
          count.format(previous) +
            (previous === 1 ? " prior launch" : " prior launches"),
          signals?.graduated != null && previous > 0
            ? signals.graduated + " graduated"
            : null,
        );
  return [
    row("👤 <b>Dev</b>", signals?.holding ? "Holds " + signals.holding : null),
    row(
      "Bought <b>" + answer(signals?.bought) + "</b>",
      "Sold <b>" + answer(signals?.sold) + "</b>",
    ),
    signals?.launcherSold ? "🔴 <b>Launcher sold</b>" : null,
    history,
  ];
}

export function scannerCard(
  coin: ScannerMarket,
  signals?: Signals,
  fees?: Claimed,
  withChart = false,
) {
  const { type, curve } = coin;
  const lines = [
    ...identity(coin, signals),
    ...(withChart ? [] : marketText(coin)),
    "",
    ...trading(coin, withChart),
    "",
    ...developer(signals),
    ...(fees && (fees.quote || fees.meme)
      ? ["", "💰 <b>Creator fees claimed</b>", claimedText(coin, fees)]
      : ["💰 Fees claimed · " + (fees ? "None" : "Unknown")]),
  ];
  const text = lines.filter((line) => line != null).join("\n");
  const url = "https://blast.fun" + coinPagePath(type);
  return {
    text,
    buttons: [
      [
        {
          text:
            curve?.lifecycle === "migration_ready"
              ? "View on Blast"
              : "Buy on Blast",
          url,
        },
      ],
      [
        { text: "24h chart", url: url + "?interval=15m&range=24h" },
        {
          text: "SuiScan",
          url: "https://suiscan.xyz/mainnet/coin/" + encodeURIComponent(type),
        },
      ],
    ],
  };
}
