import type { KitExample } from "../../../kit/catalog/example.ts";
import { LaunchesScreenExample } from "./example-phone-screen.tsx";

const examples: KitExample[] = [
  { id: "phone-quick-buy-sheet", title: "Quick buy sheet, as on the board (10 SUI)", frame: "phone", height: 844, render: () => <LaunchesScreenExample quickBuy="10" /> },
  { id: "phone-quick-buy-sheet-empty", title: "Quick buy sheet, no amount: the hint shows", frame: "phone", height: 844, render: () => <LaunchesScreenExample quickBuy="" /> },
  { id: "phone-quick-buy-sheet-low", title: "Quick buy sheet, more than the wallet holds", frame: "phone", height: 844, render: () => <LaunchesScreenExample quickBuy="200" /> },
];

export default examples;
