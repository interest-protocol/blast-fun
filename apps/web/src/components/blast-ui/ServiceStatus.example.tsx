import type { KitExample } from "./kit/catalog/example.ts";
import { ServiceDockExample, ServiceSheetExample } from "./ServiceStatus.example.client.tsx";

const examples: KitExample[] = [
  {
    id: "service-status-sheet",
    title: "Service status from Profile",
    frame: "phone",
    height: 420,
    render: () => <ServiceSheetExample />,
  },
  {
    id: "service-status-dock",
    title: "Delayed prices in the trading dock",
    frame: "desktop",
    height: 380,
    render: () => <ServiceDockExample />,
  },
];

export default examples;
