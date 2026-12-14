"use client";

import { useState } from "react";
import type { KitExample } from "./catalog/example.ts";
import { UnderlineTabs } from "./UnderlineTabs.tsx";

const tabs = ["launches", "trending", "posts"] as const;
const names = { launches: "Launches", trending: "Trending", posts: "Posts" };

function HomeTabs() {
  const [tab, setTab] = useState<(typeof tabs)[number]>("launches");
  return <UnderlineTabs label="Home lists" names={names} onTab={setTab} tab={tab} tabs={tabs} unread={{ posts: true }} />;
}

const examples: KitExample[] = [
  {
    id: "underline-tabs-home",
    title: "Home lists with unread posts",
    frame: "both",
    height: 80,
    render: () => <HomeTabs />,
  },
];

export default examples;
