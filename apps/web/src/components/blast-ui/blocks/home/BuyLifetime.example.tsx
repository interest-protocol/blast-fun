import type { KitExample } from "../../kit/catalog/example.ts";
import { HomeFrameExample } from "./desktop/example-bar.tsx";

const examples: KitExample[] = [
  { id: "buy-lifetime-modal", title: "Live ticker behind the portfolio drawer", frame: "desktop", height: 900,
    render: () => <HomeFrameExample live open="portfolio" /> },
];
export default examples;
