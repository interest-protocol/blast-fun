import type { DataListProps } from "#web/components/blast-ui/DataList.tsx";
import type { ConnectionTab } from "@blast/core/web/contracts/connections.ts";

export const CONNECTIONS = { followers: "Followers", following: "Following" } as const;

/** What both lists of people share, loading or not: who, then the follow button. */
export function connectionList(tab: ConnectionTab) {
  return { action: "wide", columns: ["Person", ""], label: CONNECTIONS[tab] } as const satisfies Partial<DataListProps<never>>;
}

export const connectionSearchName = (tab: ConnectionTab) => `Search ${tab}`;
