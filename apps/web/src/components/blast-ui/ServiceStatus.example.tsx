import type { KitExample } from "./kit/catalog/example.ts";
import { KitSheet, KitSheetHeader, KitSheetPopup } from "./kit/KitSheet.tsx";
import { type ServiceHealthView, ServiceStatusButton, StatusDetails, StatusIcon } from "./ServiceStatus.tsx";

export const online: ServiceHealthView = {
  label: "Services online", tone: "healthy", pending: false, warning: null, prices: "Live",
  connections: { you: "85 ms", backend: "12 ms", sui: "44 ms" }, impact: null, denied: false,
  refreshing: false, refresh: () => undefined,
};

const examples: KitExample[] = [
  {
    id: "service-status-sheet",
    title: "Service status from Profile",
    frame: "phone",
    height: 420,
    render: () => <KitSheet defaultOpen>
      <KitSheetPopup>
        <KitSheetHeader title="Service status" icon={<StatusIcon pending={online.pending} tone={online.tone} corner={false} />} />
        <StatusDetails status={online} />
      </KitSheetPopup>
    </KitSheet>,
  },
  {
    id: "service-status-dock",
    title: "Service status in the trading dock",
    frame: "desktop",
    height: 380,
    render: () => <ServiceStatusButton corner status={online} />,
  },
];

export default examples;
