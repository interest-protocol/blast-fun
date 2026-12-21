"use client";

import { KitSheet, KitSheetHeader, KitSheetPopup } from "./kit/KitSheet.tsx";
import { useServiceNotice, useServiceNotices } from "./service-notices.ts";
import { ServiceNotices, ServiceStatusButton, StatusDetails, StatusIcon } from "./ServiceStatus.tsx";
import { online } from "./example-service-health.ts";

export function ServiceSheetExample() {
  return <KitSheet defaultOpen>
    <KitSheetPopup>
      <KitSheetHeader title="Service status" icon={<StatusIcon pending={online.pending} tone={online.tone} />} />
      <StatusDetails status={online} />
    </KitSheetPopup>
  </KitSheet>;
}

export function ServiceRailExample() {
  return <ServiceNotices><DelayedRail /></ServiceNotices>;
}

function DelayedRail() {
  useServiceNotice("Showing last available rankings");
  const notices = useServiceNotices();
  return <ServiceStatusButton status={{ ...online, notices, prices: "Syncing", label: "Prices may be delayed", tone: "degraded" }} />;
}
