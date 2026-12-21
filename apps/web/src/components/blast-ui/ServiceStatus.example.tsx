import type { KitExample } from "./kit/catalog/example.ts";
import { ServiceRailExample, ServiceSheetExample } from "./ServiceStatus.example.client.tsx";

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
    title: "Delayed prices on the rail",
    frame: "desktop",
    height: 380,
    render: () => <ServiceRailExample />,
  },
];

export default examples;
