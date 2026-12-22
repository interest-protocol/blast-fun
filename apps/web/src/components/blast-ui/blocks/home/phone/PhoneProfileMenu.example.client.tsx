"use client";

import type { ReactNode } from "react";

import { HomeAppearanceMenu, HomeDisplay } from "../../../controls.ts";
import { online } from "../../../example-service-health.ts";
import { WalletMenuFrame } from "../../../WalletMenuFrame.example.client.tsx";
import { WalletDisclosure } from "../desktop/DesktopHeader.tsx";
import { LaunchesScreenExample } from "./example-phone-screen.tsx";
import { PhoneProfileMenu } from "./PhoneProfileMenu.tsx";

const none = () => undefined;
const viewer = { accountId: "kai", callsign: "kaimoreno", displayName: "Kai Moreno", avatarUrl: null, verified: true };

/** Home lends Display, Theme and its guide to the menu. */
function HomeMenus({ children }: Readonly<{ children: ReactNode }>) {
  return <HomeDisplay value={{ open: false, setOpen: none, focus: false, setFocus: none, top: false, setTop: none }}><HomeAppearanceMenu value={none}>{children}</HomeAppearanceMenu></HomeDisplay>;
}

export function FullProfileMenuExample() {
  return <HomeMenus><LaunchesScreenExample menuOpen profile={<PhoneProfileMenu
    notificationsHref="#notifications" onQuickBuySettings={none} profileHref="/@kaimoreno" service={online} unread viewer={viewer}
    portfolio={{ wallet: { value: "$14,251", today: { text: "+1%", dir: "up" } }, onWallet: none }}
    wallets={<WalletDisclosure collapsed count={3} label="@kai_on_x" mark={null}><WalletMenuFrame state="slush-active" /></WalletDisclosure>}
  />} /></HomeMenus>;
}

export function GuestProfileMenuExample() {
  return <HomeMenus><LaunchesScreenExample menuOpen profile={<PhoneProfileMenu onSignIn={none} service={online} />} /></HomeMenus>;
}
