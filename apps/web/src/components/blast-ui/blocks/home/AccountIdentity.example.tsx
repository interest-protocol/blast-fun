import { AccountIdentity } from "./AccountIdentity.tsx";
import type { KitExample } from "../../kit/catalog/example.ts";
import { DesktopHeader } from "./desktop/DesktopHeader.tsx";
import { PhoneProfileMenu } from "./phone/PhoneProfileMenu.tsx";

const viewer = { accountId: "kai", callsign: "kaimoreno", displayName: "Kai Moreno", avatarUrl: null, verified: true };
const examples: KitExample[] = [
  { id: "account-identity-long", title: "Long Blast display name and callsign", frame: "both",
    render: () => <AccountIdentity viewer={{ ...viewer, displayName: "Kai Moreno with a very long name", callsign: "kai_moreno_on_sui" }} /> },
  { id: "account-identity-desktop", title: "Account menu with Blast name and callsign", frame: "desktop", height: 520,
    render: () => <DesktopHeader buy={null} account={{ viewer, menuOpen: true, profileHref: "/@kaimoreno", menu: [{ label: "Settings", href: "/@kaimoreno#settings", icon: null }] }} /> },
  { id: "account-identity-phone", title: "Bottom profile menu with Blast identity", frame: "phone", height: 710,
    render: () => <PhoneProfileMenu open viewer={viewer} profileHref="/@kaimoreno" /> },
  { id: "account-identity-callsign", title: "Profile with only a callsign", frame: "phone", height: 710,
    render: () => <PhoneProfileMenu open viewer={{ ...viewer, displayName: null }} profileHref="/@kaimoreno" /> },
];

export default examples;
