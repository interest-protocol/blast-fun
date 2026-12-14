import { PenIcon, ShareIcon, GearIcon, MailIcon } from "./identity-actions.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "profile-icon-edit", title: "Edit action", frame: "both", render: () => <KitButton icon={<PenIcon />} size="sm" variant="line">Edit</KitButton> },
  { id: "profile-icon-share", title: "Share action", frame: "both", render: () => <KitButton icon={<ShareIcon />} size="sm" variant="line">Share</KitButton> },
  { id: "profile-icon-settings", title: "Settings action", frame: "both", render: () => <KitButton icon={<GearIcon />} size="sm" variant="text">Settings</KitButton> },
  { id: "profile-icon-invites", title: "Invites action", frame: "both", render: () => <KitButton icon={<MailIcon />} size="sm" variant="text">Invites</KitButton> },
];

export default examples;
