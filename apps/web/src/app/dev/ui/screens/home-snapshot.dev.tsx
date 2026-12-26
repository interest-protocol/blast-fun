// Public figures from the three visible Home lanes on dev.blast.fun, 14 Dec 2026.
// Unknown data stays absent. No wallet, production links or simulated price history.
// Columns are ticker, age or progress, holders, 24h volume, cap, 24h change, liquidity.
import type { DesktopCoin } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import type { DesktopLaneKey } from "#web/components/blast-ui/blocks/home/desktop/DesktopCoinRow.tsx";

type Captured = readonly [string, string | number | null, number | null, string | null, string, string | null, string?];
type CapturedLane = readonly [DesktopLaneKey, string, readonly Captured[]];

const snapshot: readonly CapturedLane[] = [
  ['new', 'New', [
    ['JJ', '14h', 1, '$31', '$1.3K', '−0.4%'],
    ['HEAR', '3d', 6, '$10', '$577', '+23.1%'],
    ['AUTOBOTS', '3d', 3, '<$1', '$1.3K', null],
    ['LONG', '4d', 13, '$61', '$1.9K', '−8.1%'],
    ['SEED', '4d', null, null, '$1.3K', null],
    ['MQ', '4d', null, null, '$1.3K', null],
    ['PQS', '4d', null, null, '$1.2K', null],
    ['PQ', '4d', 15, '$63', '$1.5K', '+8.7%'],
    ['WIRE', '5d', null, null, '$1.3K', null],
    ['QNTM', '5d', 2, null, '$51', null],
  ]],
  ['graduating', 'Bonding', [
    ['BLASTY', 16, 31, null, '$8K', null],
    ['BCAT', 5, 9, null, '$6.6K', null],
    ['CANT', 4, 1, null, '$6.4K', null],
    ['PQ', 3, 15, '$63', '$1.5K', '+8.7%'],
    ['TITS', 2, 6, null, '$2.3K', null],
    ['LONG', 2, 13, '$61', '$1.9K', '−8.1%'],
    ['ATCH', 1, 4, null, '$6.7K', null],
    ['BDOG', 0, 4, null, '$6K', null],
    ['BLAST', 0, 105, null, '$6K', null],
    ['MADTEO', 0, 2, null, '$6K', null],
  ]],
  ['graduated', 'Graduated', [
    ['JOEY', null, 296, '$439', '$16K', '+1.6%'],
    ['NOGAS', null, 677, '$528', '$52.9K', '−4.3%', '$32.4K'],
    ['MANIFEST', null, 3238, '$690', '$172K', '−<0.1%'],
    ['BCAT', null, 68, '$51', '$2.2K', '−5.8%'],
    ['BLAST', null, 2105, '$217', '$1.7K', '−43.0%'],
    ['Wheels', null, 481, null, '$4.7K', null],
    ['HELMET', null, 408, null, '$1.3K', null],
  ]],
];

function capturedCoin(lane: DesktopLaneKey, [symbol, stage, holders, volume, marketCap, move, liquidity]: Captured): DesktopCoin {
  const key = lane + "-" + symbol;
  return {
    key, symbol, name: symbol, href: "#" + key, address: "preview::" + key,
    links: {}, logo: null, hot: false, verified: false, priceUsd: null,
    kind: lane === "new" ? "bonding" : lane,
    age: lane === "new" ? String(stage) : null, progress: lane === "graduating" ? Number(stage) : null,
    holders, marketCap,
    change: move ? { text: move, dir: move.startsWith("+") ? "up" : "down" } : null,
    ...(volume ? { activity: {
      volume: { window: "24h", text: volume, label: "24h volume: " + volume },
      ...(liquidity ? { liquidity: { text: liquidity, label: "Bluefin pool liquidity: " + liquidity } } : {}),
    } } : {}),
  };
}

export const capturedLanes: readonly (readonly [DesktopLaneKey, string, readonly DesktopCoin[]])[] = snapshot.map(([lane, title, coins]) =>
  [lane, title, coins.map((data) => capturedCoin(lane, data))] as const);
