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
  if (minutes < 1) return "&lt;1m";
  if (minutes < 60) return minutes + "m";
  if (minutes < 1440)
    return Math.floor(minutes / 60) + "h " + (minutes % 60) + "m";
  return Math.floor(minutes / 1440) + "d";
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

export function scannerCard({
  type,
  name,
  symbol,
  holders,
  launched,
  curve,
  dex,
  market,
}: ScannerMarket) {
  const ticker = label(symbol, 18) || type.split("::")[2]!.slice(0, 18);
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
        ? age(market.clock_ms - Number(launched)) + " old"
        : null,
    ),
    "",
    row(
      market.price_usd &&
        "Price <b>$" + price.format(Number(market.price_usd)) + "</b>",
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
    "<code>" +
      type.slice(0, 8) +
      "…" +
      type.slice(62, 66) +
      "</code>  ·  " +
      new Date(market.clock_ms).toISOString().slice(11, 16) +
      " UTC",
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
