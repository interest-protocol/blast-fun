import { scannerFees } from "./fees.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import {
  cachedCoinLogo,
  fetchCoinLogo,
} from "../../../presale/receipts/logo.ts";
import { readPriceHistories } from "../../prices/history.ts";
import { scannerCard } from "./card.ts";
import { scannerSignals } from "./signals.ts";
import type { ScannerMarket } from "./market.ts";

const iconFor = cachedCoinLogo(
  (url) => fetchCoinLogo(url, { timeoutMs: 1500 }),
  { maxBytes: 4 * 1024 * 1024 },
);
let drawing = false;

async function animate(db: ReadableDatabase, coin: ScannerMarket) {
  // A single native render at a time across all General chats. Don't queue
  // image jobs behind one another or block the private poller on a slow logo.
  if (drawing || !coin.market.price_usd) return;
  drawing = true;
  try {
    const start = coin.launched ? Number(coin.launched) : null;
    const [histories, { logo }, { renderChart }] = await Promise.all([
      readPriceHistories(
        db,
        [
          {
            coinType: coin.type,
            presaleId: null,
            launchedMs: start,
            trackingStartMs: start ?? undefined,
          },
        ],
        { window: "24h", clockMs: coin.market.clock_ms, points: 96 },
      ),
      iconFor(coin.icon),
      import("./chart.ts"),
    ]);
    const points = histories[0]?.points;
    if (!points?.length) return;
    // Freeze the line at the same market snapshot as the caption.
    const end = coin.market.clock_ms;
    const line = points.filter(
      ([at]) =>
        at < end && at >= end - 86400000 && (start === null || at >= start),
    );
    line.push([end, coin.market.price_usd]);
    return await renderChart(coin, line, logo);
  } finally {
    drawing = false;
  }
}

export async function scannerSnapshot(
  db: ReadableDatabase,
  coin: ScannerMarket,
) {
  const [signals, animation, fees] = await Promise.all([
    scannerSignals(db, coin).catch(() => {
      console.warn("telegram_scanner_signals_unavailable");
      return undefined;
    }),
    animate(db, coin).catch(() => {
      console.warn("telegram_scanner_chart_unavailable");
      return undefined;
    }),
    scannerFees(db, coin).catch(() => {
      console.warn("telegram_scanner_fees_unavailable");
      return undefined;
    }),
  ]);
  const media =
    animation && animation.length <= 1024 * 1024 ? animation : undefined;
  const card = scannerCard(coin, signals, fees, !!media);
  if (media && card.text.length <= 1024)
    return {
      ...card,
      animation: media,
      fallbackText: scannerCard(coin, signals, fees).text,
    };
  return media ? scannerCard(coin, signals, fees) : card;
}
