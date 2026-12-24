import type { KitExample } from "../../../kit/catalog/example.ts";
import { FullProfileMenuExample, GuestProfileMenuExample } from "./PhoneProfileMenu.example.client.tsx";
import { SlushLogo, XLogo } from "../../../Icons.tsx";
import { WalletMenuFrame } from "../../../WalletMenuFrame.example.client.tsx";
import { LaunchesScreenExample } from "./example-phone-screen.tsx";

const examples: KitExample[] = [
  { id: "phone-profile-menu", title: "Profile sheet over Home", frame: "phone", height: 844, render: () => <LaunchesScreenExample menuOpen /> },
  { id: "phone-profile-menu-full", title: "Profile sheet with every row, wallets folded", frame: "phone", height: 844, render: () => <FullProfileMenuExample mark={<XLogo />}><WalletMenuFrame state="x-active" /></FullProfileMenuExample> },
  { id: "phone-profile-menu-one-wallet", title: "Profile sheet with one wallet, nothing unread", frame: "phone", height: 844, render: () => <FullProfileMenuExample count={1} mark={<XLogo />} unread={false}><WalletMenuFrame state="x-only" /></FullProfileMenuExample> },
  { id: "phone-profile-menu-long-name", title: "Profile sheet, wallets unfolded, one with a long name", frame: "phone", height: 844, render: () => <FullProfileMenuExample address="0x5be1…5be1" mark={<SlushLogo />} unfolded><WalletMenuFrame state="long-name" /></FullProfileMenuExample> },
  { id: "phone-profile-menu-guest", title: "Profile sheet for a guest", frame: "phone", height: 844, render: () => <GuestProfileMenuExample /> },
];

export default examples;
