"use client";

import type { ReactNode } from "react";

import { HomeAppearanceMenu, HomeDisplay } from "../../../controls.ts";
import { online } from "../../../example-service-health.ts";
import { WalletDisclosure } from "../desktop/DesktopHeader.tsx";
import { LaunchesScreenExample } from "./example-phone-screen.tsx";
import { PhoneProfileMenu } from "./PhoneProfileMenu.tsx";

const none = () => undefined;
const viewer = { accountId: "kai", callsign: "kaimoreno", displayName: "Kai Moreno", avatarUrl: null, verified: true };

/** Home lends Display, Theme and its guide to the menu. */
function HomeMenus({ children }: Readonly<{ children: ReactNode }>) {
  return <HomeDisplay value={{ open: false, setOpen: none, focus: false, setFocus: none, top: false, setTop: none, side: false, setSide: none }}><HomeAppearanceMenu value={none}>{children}</HomeAppearanceMenu></HomeDisplay>;
}

/** `children` is the wallet list; `unfolded` shows it open. */
export function FullProfileMenuExample({ children, count = 3, mark, address = "0x7a3f…7a3f", unfolded = false, unread = true }: Readonly<{
  children: ReactNode; count?: number; mark: ReactNode; address?: string; unfolded?: boolean; unread?: boolean;
}>) {
  return <HomeMenus><LaunchesScreenExample menuOpen profile={<PhoneProfileMenu
    notificationsHref="#notifications" onQuickBuySettings={none} profileHref="/@kaimoreno" service={online} unread={unread} viewer={viewer}
    portfolio={{ wallet: { value: "$14,251", today: { text: "+1%", dir: "up" } }, onWallet: none }}
    wallets={<WalletDisclosure collapsed count={count} defaultOpen={unfolded} label={address} mark={mark}>{children}</WalletDisclosure>}
  />} /></HomeMenus>;
}

export function GuestProfileMenuExample() {
  return <HomeMenus><LaunchesScreenExample menuOpen profile={<PhoneProfileMenu onSignIn={none} service={online} />} /></HomeMenus>;
}
