import { PROFILE_LINK_KINDS } from "@blast/core/web/contracts/profile-links.ts";
import { ProfileLinkIcon, ProfileLinks } from "./ProfileLinks.tsx";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "links-all", title: "Every site", frame: "both", render: () => <ProfileLinks links={{ telegram: "kai_moreno", youtube: "@kai", pump: "kai", fomo: "kai" }} x="kai_trades" /> },
  { id: "links-x", title: "X only", frame: "both", render: () => <ProfileLinks x="kai_trades" /> },
  { id: "links-marks", title: "Marks in Edit profile", frame: "both", render: () => <>{PROFILE_LINK_KINDS.map(kind => <ProfileLinkIcon key={kind} kind={kind} />)}</> },
];

export default examples;
