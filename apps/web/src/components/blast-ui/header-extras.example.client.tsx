"use client";

import { DesktopHeader } from "./blocks/home/desktop/DesktopHeader.tsx";
import { KitButtonLink } from "./kit/KitButton.tsx";
import { HeaderExtrasProvider, HeaderLead, useHeaderExtras } from "./header-extras.tsx";

function CoinHeader() {
  const { lead } = useHeaderExtras();
  return <DesktopHeader buy={null} account={null} lead={lead} />;
}

export function HeaderLeadExample() {
  return <HeaderExtrasProvider>
    <HeaderLead><KitButtonLink href="#graduated" variant="text" size="sm">Graduated</KitButtonLink></HeaderLead>
    <CoinHeader />
  </HeaderExtrasProvider>;
}
