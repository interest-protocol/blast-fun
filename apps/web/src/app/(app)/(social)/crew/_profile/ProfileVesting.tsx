"use client";

import { useState } from "react";
import type { VestingTab } from "#web/components/blast-ui/blocks/profile/tool-frames.tsx";
import { useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { MyVestings } from "#web/components/vesting/MyVestings.tsx";
import { VestingHeader } from "#web/components/vesting/VestingHeader.tsx";

export default function ProfileVesting() {
  const [tab, setTab] = useState<VestingTab>("receiving");
  useListContent("profile:vesting", tab, setTab, { restoreOnMount: true });
  return <>
    <VestingHeader />
    <MyVestings onTab={setTab} tab={tab} />
  </>;
}
