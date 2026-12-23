import type { ReactNode } from "react";

import type { KitExample } from "./catalog/example.ts";
import { SkeletonText } from "../Skeleton.tsx";
import { HintedTabs, HomeTabs } from "./UnderlineTabs.example.client.tsx";
import { UnderlineLinks } from "./UnderlineTabs.tsx";

const links = (followers: ReactNode, following: ReactNode) => [
  { href: "/@kai/followers", label: "Followers", current: true, count: followers },
  { href: "/@kai/following", label: "Following", current: false, count: following },
];

const examples: KitExample[] = [
  {
    id: "underline-tabs-home",
    title: "Home lists with unread posts",
    frame: "both",
    height: 80,
    render: () => <HomeTabs />,
  },
  {
    id: "underline-tabs-hints",
    title: "Names a newcomer may not know",
    frame: "both",
    height: 80,
    render: () => <HintedTabs />,
  },
  {
    id: "underline-links",
    title: "Places with a count each",
    frame: "both",
    height: 80,
    render: () => <UnderlineLinks label="Profile connections" links={links("1,204", "34")} />,
  },
  {
    id: "underline-links-loading",
    title: "Counts still loading",
    frame: "both",
    height: 80,
    render: () => <UnderlineLinks label="Profile connections" links={links(<SkeletonText>00</SkeletonText>, <SkeletonText>00</SkeletonText>)} />,
  },
];

export default examples;
