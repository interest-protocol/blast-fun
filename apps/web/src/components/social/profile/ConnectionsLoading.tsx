"use client";

import { useParams, usePathname } from "next/navigation";
import { BackBar } from "#web/components/blast-ui/PageBack.tsx";
import { DataList, type DataListProps } from "#web/components/blast-ui/DataList.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import type { ConnectionTab } from "@blast/core/web/contracts/connections.ts";
import { CONNECTIONS, ConnectionTabs } from "./ConnectionTabs";

/** What both lists of people share, loading or not: who, then the follow button. */
export function connectionList(tab: ConnectionTab) {
  return { action: "wide", columns: ["Person", ""], label: CONNECTIONS[tab] } as const satisfies Partial<DataListProps<never>>;
}

export const connectionSearchName = (tab: ConnectionTab) => `Search ${tab}`;

export function ConnectionsLoading() {
  const pathname = usePathname();
  const params = useParams<{ callsign: string }>();
  const callsign = params?.callsign ?? "";
  const tab = pathname?.endsWith("/following") ? "following" : "followers";
  return <>
    <BackBar href={`/@${callsign}`} label={`@${callsign}`} />
    <PageHeader title={CONNECTIONS[tab]} sub={`@${callsign}`} />
    <ConnectionTabs callsign={callsign} countsLoading tab={tab} />
    <DataList {...connectionList(tab)} itemKey={() => ""} items={[]} pending row={() => null} search={{ placeholder: connectionSearchName(tab) }} />
  </>;
}
