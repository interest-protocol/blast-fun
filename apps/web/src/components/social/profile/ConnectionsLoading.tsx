"use client";

import { useParams } from "next/navigation";
import { usePublicPathname } from "#web/components/ui-libraries/use-public-pathname.ts";
import { BackBar } from "#web/components/blast-ui/PageBack.tsx";
import { DataList } from "#web/components/blast-ui/DataList.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { CONNECTIONS, connectionList, connectionSearchName } from "./connection-list.ts";
import { ConnectionTabs } from "./ConnectionTabs";

export function ConnectionsLoading() {
  const pathname = usePublicPathname();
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
