import type { KitExample } from "../../../kit/catalog/example.ts";
import { FullProfileMenuExample, GuestProfileMenuExample } from "./PhoneProfileMenu.example.client.tsx";
import { LaunchesScreenExample } from "./example-phone-screen.tsx";

const examples: KitExample[] = [
  { id: "phone-profile-menu", title: "Profile sheet over Home", frame: "phone", height: 844, render: () => <LaunchesScreenExample menuOpen /> },
  { id: "phone-profile-menu-full", title: "Profile sheet with every row, wallets folded", frame: "phone", height: 844, render: () => <FullProfileMenuExample /> },
  { id: "phone-profile-menu-guest", title: "Profile sheet for a guest", frame: "phone", height: 844, render: () => <GuestProfileMenuExample /> },
];

export default examples;
