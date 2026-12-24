"use client";

import { online } from "./example-service-health.ts";
import { ServiceStatusButton } from "./ServiceStatus.tsx";

/** The health view carries its own retry, so the warning is built in the browser. */
export function ServiceWarningExample() {
  return <ServiceStatusButton mobile status={{ ...online, label: "Prices may be delayed", tone: "degraded" }} />;
}
