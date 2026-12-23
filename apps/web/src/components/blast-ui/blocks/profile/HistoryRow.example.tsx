import { CORE_COINS } from "@blast/core/modules/social/portfolio/core-coins.ts";
import type { HistoryEvent } from "@blast/core/web/contracts/account-history.ts";
import type { ReactNode } from "react";
import { AvatarBall } from "../../kit/AvatarBall.tsx";
import { CoinRow } from "../../CoinRow.tsx";
import { DataList, DataRow, RowTime } from "../../DataList.tsx";
import type { KitExample } from "../../kit/catalog/example.ts";
import { HistoryRow } from "./HistoryRow.tsx";
import { HISTORY_COLUMNS } from "./tool-frames.tsx";

const rewardType = CORE_COINS.find(coin => coin.symbol === "ONE")?.coinType;
if (!rewardType) throw new Error("Missing ONE reward example coin");

const trade = {
  id: "1", digest: "9mRqxKcV3eXyBPsGvN4kU7Lq2DtWfAhZoJ8cY5nT1aE", kind: "trade_buy", venue: "Curve", wallet: "0x" + "a".repeat(64), timestamp_ms: "1789448400000",
  coin_type: "0x2::kite::KITE", symbol: "KITE", decimals: 6, coin_atoms: "20000000", quote_type: "0x3::usdc::USDC",
  quote_atoms: "9500000", quote_decimals: 6, quote_symbol: "USDC", refund_atoms: null, usd_value: "9.50",
} as const satisfies HistoryEvent;
const moved = { ...trade, venue: null, counterparty: "0x" + "b".repeat(64), usd_value: null };
const at = Number(trade.timestamp_ms);
const now = at + 3_600_000;
const time = <RowTime at={at} now={now} />;

const list = (events: readonly HistoryEvent[]) => <DataList action columns={HISTORY_COLUMNS.transactions} items={events} itemKey={event => event.id} label="Transactions"
  row={event => <HistoryRow event={event} nowMs={now} />} />;
const one = (tab: "coins" | "wallets" | "likes", rows: readonly ReactNode[]) => <DataList columns={HISTORY_COLUMNS[tab]} items={rows.map((row, id) => ({ id, row }))}
  itemKey={({ id }) => String(id)} label="History" row={({ row }) => row} />;

const examples: KitExample[] = [
  { id: "history-coins", title: "Coin visit and change", frame: "both", height: 440, render: () => one("coins", [
    <CoinRow coin={{ type: trade.coin_type, symbol: trade.symbol }} href="/" key="coin" note="+7.87%" noteTone="up" sub={time} value="$4.88M" />,
  ]) },
  { id: "history-wallets", title: "Wallet and profile visits", frame: "both", height: 440, render: () => one("wallets", [
    <DataRow copy={{ value: trade.wallet, label: "Copy the full address" }} href="/" key="wallet" mark={<AvatarBall decorative name="a" />} name="0xaaaa…aaaa" sub="Wallet" value={time} />,
    <DataRow href="/" key="profile" mark={<AvatarBall decorative name="kai" />} name="@kai" sub="Profile" value={time} />,
  ]) },
  { id: "history-likes", title: "Liked posts with and without a coin", frame: "both", height: 440, render: () => one("likes", [
    <DataRow href="/" key="coin" mark={<AvatarBall decorative name="kai" />} name="@kai" note={time} sub="First breakout after the migration" value="LOFI" />,
    <DataRow href="/" key="post" mark={<AvatarBall decorative name="kai" />} name="@kai" note={time} sub="What are you watching?" value="—" />,
  ]) },
  { id: "history-trades", title: "Trading activity", frame: "both", height: 440, render: () => list([trade, { ...trade, id: "2", kind: "trade_sell" }]) },
  { id: "history-movement", title: "Sent and received", frame: "both", height: 440, render: () => list([{ ...moved, kind: "transfer_out" }, { ...moved, id: "2", kind: "transfer_in" }]) },
  { id: "history-rewards", title: "Rewards and presales", frame: "both", height: 440, render: () => list([
    { ...trade, kind: "reward_paid", coin_atoms: null, quote_type: rewardType, quote_symbol: null, venue: null, usd_value: null },
    { ...trade, id: "2", kind: "presale_claim", refund_atoms: "4000000", venue: null },
    { ...trade, id: "3", kind: "presale_commit", coin_atoms: "0", usd_value: null, venue: null },
  ]) },
  { id: "history-loading", title: "Loading: rows in the real row's shape", frame: "both", height: 440, render: () => <DataList action columns={HISTORY_COLUMNS.transactions}
    items={[]} itemKey={String} label="Transactions" pending row={() => null} /> },
];

export default examples;
