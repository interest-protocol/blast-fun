import type { KitExample } from "../../../kit/catalog/example.ts";
import { HomeFrameExample } from "../desktop/example-bar.tsx";
import { PhoneWalletExample } from "../wallet/example-wallet.tsx";
import { SellAllExample } from "./example-sell-all.tsx";
import { SellAllSheet } from "./SellAllSheet.tsx";

const noop = () => {};

const examples: KitExample[] = [
  { id: "sell-all-drawer", title: "Sell all in the portfolio drawer", frame: "desktop", height: 900, render: () => <HomeFrameExample initialPage="sell-all" open="portfolio" /> },
  { id: "sell-all-button-phone", title: "Sell all above your coins, in the wallet sheet", frame: "phone", height: 844, render: () => <PhoneWalletExample /> },
  { id: "sell-all-phone", title: "Sell all in its sheet", frame: "phone", height: 844, render: () => <SellAllSheet onBack={noop} open><SellAllExample phone /></SellAllSheet> },
  { id: "sell-all-loading", title: "Sell all, prices on their way", frame: "phone", height: 844, render: () => <SellAllSheet onBack={noop} open><SellAllExample phone state="loading" /></SellAllSheet> },
  { id: "sell-all-signing", title: "Sell all, waiting for the wallet", frame: "phone", height: 844, render: () => <SellAllSheet onBack={noop} open><SellAllExample phone state="signing" /></SellAllSheet> },
];

export default examples;
