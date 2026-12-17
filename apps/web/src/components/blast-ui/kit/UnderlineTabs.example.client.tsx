"use client";

import { useState } from "react";
import { UnderlineTabs } from "./UnderlineTabs.tsx";

const tabs = ["launches", "trending", "posts"] as const;
const names = { launches: "Launches", trending: "Trending", posts: "Theses" };

export function HomeTabs() {
  const [tab, setTab] = useState<(typeof tabs)[number]>("launches");
  return <UnderlineTabs label="Home lists" names={names} onTab={setTab} tab={tab} tabs={tabs} unread={{ posts: true }} />;
}
