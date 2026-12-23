"use client";

import type { ReactNode } from "react";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { PhoneHeader } from "#web/components/blast-ui/blocks/home/phone/PhoneHeader.tsx";
import { PhoneTicker } from "#web/components/blast-ui/blocks/home/phone/PhoneTicker.tsx";
import styles from "#web/components/blast-ui/AppShell.module.css";
import { HOME_PATH } from "#web/components/blast-ui/nav.ts";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";

import { WalletPreview } from "./wallet-preview.ts";

/** The same wallet slot in its final column. Only the interactive tree owns the visit. */
export function WalletStart({ app, children }: Readonly<{ app: ReactNode; children: ReactNode }>) {
  if (useHydrated()) return app;
  return <WalletPreview value>
    <noscript><KitButtonLink href="?nojs=1" prefetch={false}>Open wallet without JavaScript</KitButtonLink></noscript>
    <div className={styles.shell} data-no-aside="" data-wallet-start="" inert>
      <div className={styles.phoneChrome} data-kit="">
        <PhoneHeader accountState="loading" homeHref={HOME_PATH} ticker={<PhoneTicker buy={null} pending />} wallet={null} />
      </div>
      <main className={styles.main} data-shell-column="" id="main">
        <div className={styles.view} id="view">{children}</div>
      </main>
    </div>
  </WalletPreview>;
}
