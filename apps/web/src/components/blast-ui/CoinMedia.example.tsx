import { CoinMedia } from "./CoinMedia.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "coin-media-poster", title: "Static poster", frame: "both", height: 80, render: () =>
    <CoinMedia alt="" height={64} src="/blast-ui/coins/v1-helmet.jpg" width={64} /> },
];
export default examples;
