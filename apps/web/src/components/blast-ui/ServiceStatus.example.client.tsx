"use client";

import { KitSheet, KitSheetHeader, KitSheetPopup } from "./kit/KitSheet.tsx";
import { type ServiceHealthView, ServiceStatusButton, StatusDetails, StatusIcon } from "./ServiceStatus.tsx";

export const online: ServiceHealthView = {
  label: "Services online", tone: "healthy", pending: false, warning: null, prices: "Live",
  connections: { you: "85 ms", backend: "12 ms", sui: "44 ms" }, impact: null, denied: false,
  refreshing: false, refresh: () => undefined,
};

export function ServiceSheetExample() {
  return <KitSheet defaultOpen>
    <KitSheetPopup>
      <KitSheetHeader title="Service status" icon={<StatusIcon pending={online.pending} tone={online.tone} corner={false} />} />
      <StatusDetails status={online} />
    </KitSheetPopup>
  </KitSheet>;
}

export function ServiceDockExample() {
  return <ServiceStatusButton corner status={online} />;
}
