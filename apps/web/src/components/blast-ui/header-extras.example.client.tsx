"use client";

import { DesktopHeader } from "./blocks/home/desktop/DesktopHeader.tsx";
import { HelmetMark } from "./Icons.tsx";
import { RouteLink } from "./NavigationLink.tsx";
import { BackLink } from "./PageBack.tsx";
import { HeaderExtrasProvider, HeaderLead, useHeaderExtras } from "./header-extras.tsx";

function CoinHeader() {
  const { lead } = useHeaderExtras();
  return <DesktopHeader buy={null} account={null} lead={<><RouteLink aria-label="Blast home" href="/"><HelmetMark /></RouteLink>{lead}</>} />;
}

export function HeaderLeadExample() {
  return <HeaderExtrasProvider>
    <HeaderLead><BackLink header href="/" label="Graduated" /></HeaderLead>
    <CoinHeader />
  </HeaderExtrasProvider>;
}
