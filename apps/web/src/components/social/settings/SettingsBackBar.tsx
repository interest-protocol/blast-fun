"use client";

import { profilePath } from "#web/components/blast-ui/nav.ts";
import { PageBack } from "#web/components/blast-ui/PageBack.tsx";
import { useHydrated } from "../profile/use-profile-data";
import { useSignInGate, useSocialViewer } from "../SignInGate";
import styles from "./SettingsView.module.css";

export function SettingsBackBarView({ profileHref }: Readonly<{ profileHref: string }>) {
  return <div className={styles.backbar} data-back-bar="">
    <PageBack parent={{ href: profileHref, label: "Profile" }} />
  </div>;
}

/** The page's back bar, for the signed-in viewer (a visitor's "Profile" is sign-in, as the shell's is). */
export function SettingsBackBar() {
  const viewer = useSocialViewer();
  const gate = useSignInGate();
  const hydrated = useHydrated();
  const callsign = hydrated && viewer.signedIn ? viewer.callsign : null;
  return <SettingsBackBarView profileHref={callsign ? profilePath(callsign) : gate.signInHref} />;
}
