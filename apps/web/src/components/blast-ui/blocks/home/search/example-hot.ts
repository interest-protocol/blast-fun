/* Example only: the board's Hot cards, as data, so the panel's example file exports components alone. */
import type { HotCoinCard } from "./HotCoins.tsx";

/** A line that rises, falls or barely moves, so the cards show all three colours. */
export const exampleHotLine = (dir: "up" | "down" | "flat"): number[] => {
  const step = dir === "up" ? 1.6 : dir === "down" ? -1.4 : 0.05;
  return Array.from({ length: 24 }, (_, n) => 100 + step * n + Math.sin(n / 2) * 2.2);
};

/**
 * The board's Hot strip with nothing typed: what is moving, card by card. It carries every case
 * the card has to draw — a rising, a falling and a flat line, a verified coin, a coin whose
 * figures have not landed, and a name and ticker far longer than the card is wide.
 */
export const BOARD_HOT: readonly HotCoinCard[] = [
  { key: "c:STONE", href: "#STONE", name: "Stone Cut", symbol: "STONE", tone: "cyan", verified: true, value: "$48.2K", spark: exampleHotLine("up"), sparkTrend: "up", change: { text: "+12.4%", dir: "up" }, label: "Stone Cut, STONE, market cap $48.2K, +12.4% over 24h, verified" },
  { key: "c:SNOW", href: "#SNOW", name: "Snowball", symbol: "SNOW", tone: "violet", value: "$52.1K", spark: exampleHotLine("up"), sparkTrend: "up", change: { text: "+8.1%", dir: "up" }, label: "Snowball, SNOW, market cap $52.1K, +8.1% over 24h" },
  { key: "c:AUG", href: "#AUG", name: "August", symbol: "AUG", tone: "warn", value: "$148K", spark: exampleHotLine("up"), sparkTrend: "up", change: { text: "+3.8%", dir: "up" }, label: "August, AUG, market cap $148K, +3.8% over 24h" },
  { key: "c:MOON", href: "#MOON", name: "Paper Moon", symbol: "MOON", tone: "neutral", value: "$9.4K", spark: exampleHotLine("down"), sparkTrend: "down", change: { text: "−2.6%", dir: "down" }, label: "Paper Moon, MOON, market cap $9.4K, −2.6% over 24h" },
  { key: "c:HUSH", href: "#HUSH", name: "Hush", symbol: "HUSH", tone: "neutral", value: "$1.1K", spark: exampleHotLine("flat"), sparkTrend: "flat", change: { text: "0.0%", dir: "flat" }, label: "Hush, HUSH, market cap $1.1K, 0.0% over 24h" },
  { key: "c:LONGNAME", href: "#LONG", name: "A very long coin name indeed", symbol: "LONGTICKER", tone: "violet", value: null, change: null, label: "A very long coin name indeed, LONGTICKER" },
];
