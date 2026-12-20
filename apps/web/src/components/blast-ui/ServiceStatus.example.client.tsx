"use client";

import { KitSheet, KitSheetHeader, KitSheetPopup } from "./kit/KitSheet.tsx";
import { ServiceStatusButton, StatusDetails, StatusIcon } from "./ServiceStatus.tsx";
import { online } from "./example-service-health.ts";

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
