import { TradeFill } from "./CoinAmount.tsx";
import type { KitExample } from "./kit/catalog/example.ts";
import { LiveToast } from "./Toasts.example.client.tsx";

const digest = "8qXkZ1Yc9pT4vJ7mN2wR5sB6dF3gH1kL9xC4aE7uQ2nM";

const examples: KitExample[] = [
  {
    // The viewer's own transaction, on every page: what happened, and its link on their explorer.
    id: "toast-transaction",
    title: "Transaction toast",
    frame: "both",
    height: 300,
    render: () => (
      <LiveToast
        title="Bought 47,566 MOON for 10 SUI"
        options={{
          titleContent: <TradeFill verb="Bought" first={{ amount: "47,566", symbol: "MOON" }} second={{ amount: "10", symbol: "SUI", coinType: "0x2::sui::SUI" }} />,
          transaction: { digest, status: "confirmed" },
        }}
      />
    ),
  },
  {
    // A buy whose viewer may write why: one more link in the same row.
    id: "toast-transaction-after-buy",
    title: "Transaction toast of a buy, with a second link",
    frame: "both",
    height: 300,
    render: () => (
      <LiveToast
        afterBuy="Add thesis"
        title="Bought 47,566 MOON for 10 SUI"
        options={{
          titleContent: <TradeFill verb="Bought" first={{ amount: "47,566", symbol: "MOON" }} second={{ amount: "10", symbol: "SUI", coinType: "0x2::sui::SUI" }} />,
          transaction: { digest, status: "confirmed", side: "buy", coin: { coinType: "moon", symbol: "MOON" } },
        }}
      />
    ),
  },
  {
    // A name bought on the coin page: its window is closed, and its link is one press away.
    id: "toast-transaction-name",
    title: "Transaction toast of a coin's name",
    frame: "both",
    height: 300,
    render: () => <LiveToast title="You own nova" options={{ sub: "blast.fun/coin/nova", transaction: { digest, status: "confirmed" }, also: { label: "Copy link", onClick: () => undefined } }} />,
  },
  {
    id: "toast-transaction-pending",
    title: "Transaction toast, sent and not confirmed yet",
    frame: "both",
    height: 300,
    render: () => <LiveToast title="Trade sent" options={{ sub: "Your coins update when it lands", transaction: { digest, status: "pending" } }} />,
  },
  {
    id: "toast-transaction-failed",
    title: "Transaction toast, failed on Sui",
    frame: "both",
    height: 300,
    render: () => <LiveToast title="Trade failed on Sui" options={{ tone: "error", sub: "No coins were traded.", transaction: { digest, status: "confirmed" } }} />,
  },
  {
    id: "toast-transaction-long",
    title: "Transaction toast, long coin name",
    frame: "both",
    height: 300,
    render: () => (
      <LiveToast
        title="Sold 1,284,117,650,000 SUPERCALIFRAGILISTIC for 0.000000482 SUI"
        options={{
          titleContent: <TradeFill verb="Sold" first={{ amount: "1,284,117,650,000", symbol: "SUPERCALIFRAGILISTIC" }} second={{ amount: "0.000000482", symbol: "SUI", coinType: "0x2::sui::SUI" }} />,
          transaction: { digest, status: "confirmed" },
        }}
      />
    ),
  },
  {
    // Not a transaction: one line that closes on its own.
    id: "toast-plain",
    title: "Plain toast",
    frame: "both",
    height: 300,
    render: () => <LiveToast title="Copied address" />,
  },
  {
    id: "toast-failed-long",
    title: "Failed toast, long",
    frame: "both",
    height: 300,
    render: () => <LiveToast title="Blast couldn’t read the latest on-chain state. Nothing was signed. Try again shortly." options={{ tone: "error" }} />,
  },
];

export default examples;
