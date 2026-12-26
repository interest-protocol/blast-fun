import type { KitExample } from "./kit/catalog/example.ts";
import { IntentLink, NavPending, PrimaryLink, RouteLink } from "./NavigationLink.tsx";

const examples: KitExample[] = [
  { id: "navigation-primary", title: "Primary navigation", frame: "both", render: () => <PrimaryLink href="/">Home</PrimaryLink> },
  { id: "navigation-route", title: "Route with pending label", frame: "both", render: () =>
    <RouteLink href="/launch"><NavPending label="Opening Launch">Launch</NavPending></RouteLink> },
  { id: "navigation-intent", title: "Prefetch on intent", frame: "both", render: () =>
    <IntentLink href="/portfolio">Portfolio</IntentLink> },
];

export default examples;
