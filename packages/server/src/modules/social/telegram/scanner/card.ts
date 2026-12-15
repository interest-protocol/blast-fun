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
  bought: boolean | null;
  sold: boolean | null;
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
      : "Bonding " + curve.progress_bps / 100 + "%"
    : curve?.lifecycle === "migration_ready"
      ? "Migration ready"
      : "Graduated";
}

function activity(market: ScannerMarket["market"], dex: ScannerMarket["dex"]) {
  const day = market.windows["24h"];
  const sides = dex?.swaps.sides;
  const counts = sides ?? day;
  const volume = dex
    ? dex.volume.usd
    : Number(day.bought_usd) + Number(day.sold_usd);
  const partial = dex
    ? !dex.volume.usd_complete
    : day.unpriced_buys + day.unpriced_sells > 0;
  const showVolume = volume !== null && (!partial || Number(volume) > 0);
  const heading = dex ? "24h" : "24h tracked";
  const dollars = showVolume
    ? "  ·  " +
      (partial ? "Priced volume " : "Volume ") +
      "$" +
      compact.format(Number(volume))
    : "";
  return [
    "<b>" + heading + "</b>" + dollars,
    (dex && !sides ? "Tracked  " : "") +
      "🟢 " +
      count.format(counts.buys) +
      " buys  ·  🔴 " +
      count.format(counts.sells) +
      " sells",
    ...(sides
      ? []
      : [
          count.format(day.buyers) +
            " buyers  ·  " +
            count.format(day.sellers) +
            " sellers",
        ]),
  ];
}

export function scannerCard(coin: ScannerMarket, signals?: Signals) {
  const { type, name, verified, holders, launched, curve, dex, market } = coin;
  const ticker = symbolOf(coin);
  const title = label(name, 32);
  const row = (...parts: (string | null)[]) =>
    parts.filter(Boolean).join("  ·  ");
  const moves = (["5m", "1h", "24h"] as const).map((window) => {
    const bps = market.windows[window].change_bps;
    return bps === null ? null : window + " " + change.format(bps / 100) + "%";
  });
  const stage = stageOf(curve);
  const cap = dollars(market.market_cap_usd);
  const liquidity = dollars(market.liquidity_usd);
  const text = [
    row(
      "<b>$" +
        ticker +
        "</b>" +
        (title && title !== ticker ? "  " + title : ""),
      "Sui",
    ),
    row(
      stage,
      launched && Number(launched) <= market.clock_ms
        ? "Launched " + age(market.clock_ms - Number(launched))
        : null,
    ),
    "",
    row(
      market.price_usd && "Price <b>" + displayPrice(market.price_usd) + "</b>",
      cap && "MCap <b>" + cap + "</b>",
    ),
    row(
      liquidity && "Liquidity " + liquidity,
      holders !== null ? count.format(Number(holders)) + " holders" : null,
    ),
    row(...moves),
    "",
    ...activity(market, dex),
    "",
    row(
      "Post-Quantum <b>" + answer(signals?.quantum) + "</b>",
      signals?.holding ? "Dev holds <b>" + signals.holding + "</b>" : null,
      verified ? "Verified team" : null,
    ),
    row(
      "Dev bought <b>" + answer(signals?.bought) + "</b>",
      "Dev sold <b>" + answer(signals?.sold) + "</b>",
    ),
  ]
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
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
