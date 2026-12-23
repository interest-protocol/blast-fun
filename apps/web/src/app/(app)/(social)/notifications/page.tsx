import type { Metadata } from "next";

import { SignalsScreen } from "#web/components/social/signals/SignalsScreen.tsx";

// The browser reads this page's data itself, so a return within 5 minutes needs nothing from the server.
export const unstable_dynamicStaleTime = 300;

export const metadata: Metadata = { title: "Signals", robots: { index: false, follow: false } };

/**
 * `/notifications`, which the bell opens: the signed-in account's own signals, read in the browser with the viewer's
 * credentials (personal data, never server-rendered or cached). The social layout already answers not-found while the
 * social feed is off.
 */
export default function SignalsPage() {
  return <SignalsScreen />;
}
