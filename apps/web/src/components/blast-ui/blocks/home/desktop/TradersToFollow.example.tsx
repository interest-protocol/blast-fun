import type { KitExample } from "../../../kit/catalog/example.ts";
import { TradersToFollowExample } from "./TradersToFollow.example.client.tsx";

const TRADERS = [
  { key: "mooncat", name: "mooncat", href: "#mooncat", profit: "$1.24K" },
  { key: "deepblue", name: "deepblue", href: "#deepblue", profit: "$812" },
  { key: "long", name: "Aleksandra Konstantinopoulou-Whitfield", href: "#long", profit: "$42.10" },
];

const examples: KitExample[] = [
  { id: "traders-to-follow", title: "The week's best traders, beside the Theses", frame: "desktop", height: 760, render: () => <TradersToFollowExample traders={TRADERS} /> },
  { id: "traders-to-follow-loading", title: "Loading", frame: "desktop", height: 760, render: () => <TradersToFollowExample traders={null} /> },
];

export default examples;
