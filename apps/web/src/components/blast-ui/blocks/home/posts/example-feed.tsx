import type { TradeLineModel } from "../TradeLine.tsx";
import type { FeedTrade } from "./FeedTrades.tsx";
import { PostBuyExample } from "./PostBuy.example.client.tsx";
import type { PostFrame } from "./PostParts.tsx";

const who = (name: string) => ({ name, toneKey: name, href: `#${name}` });
const coin = (symbol: string) => ({ symbol, toneKey: symbol, href: `#${symbol}` });

/** Made-up trades: a person's, a wallet's, a sale joined, one nobody reported a trader for, and a name and ticker too long for a phone. */
const FEED_TRADES: readonly TradeLineModel[] = [
  { id: "1", side: "buy", who: who("mooncat"), amount: "$42", cap: "$27.6K", age: "now", coin: coin("AUG"), label: "mooncat bought $42 of AUG at $27.6K market cap, now" },
  { id: "2", side: "sell", who: who("0x1a2b…9f0e"), amount: "$1.18K", cap: "$295K", age: "18m", coin: coin("STONE"), label: "0x1a2b…9f0e sold $1.18K of STONE at $295K market cap, 18m ago" },
  { id: "3", side: "join", who: who("deepblue"), amount: "$64", cap: null, age: "23m", coin: coin("VELA"), label: "deepblue joined with $64 of VELA, 23m ago" },
  { id: "4", side: "buy", who: null, amount: "$8", cap: "$4.6M", age: "3d", coin: coin("QCAT"), label: "Someone bought $8 of QCAT at $4.6M market cap, 3d ago" },
  { id: "5", side: "sell", who: who("a_very_long_callsign"), amount: "$12.4K", cap: "$4.6M", age: "4d", coin: coin("AVERYLONGTICKERNAME"), label: "a_very_long_callsign sold $12.4K of AVERYLONGTICKERNAME at $4.6M market cap, 4d ago" },
];

/** Each with its buy, except the sale: a raise already joined has none. */
export const feedTrades = (frame: PostFrame): readonly FeedTrade[] => FEED_TRADES.map((trade) => ({
  trade, buy: trade.side === "join" ? null : <PostBuyExample frame={frame} name={trade.coin.symbol} />,
}));
