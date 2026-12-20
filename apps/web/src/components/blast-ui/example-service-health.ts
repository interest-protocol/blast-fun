import type { ServiceHealthView } from "./ServiceStatus.tsx";

export const online: ServiceHealthView = {
  label: "Services online", tone: "healthy", pending: false, warning: null, prices: "Live",
  connections: { you: "85 ms", backend: "12 ms", sui: "44 ms" }, impact: null, denied: false,
  refreshing: false, refresh: () => undefined,
};
