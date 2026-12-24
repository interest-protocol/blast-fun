import Link from "next/link";
import type { ReactNode } from "react";
import { HomeAppearance } from "./blast-ui/Appearance.tsx";
import { BlastUiRoot } from "./blast-ui/BlastUiRoot.tsx";
import { GuestSettings } from "./blast-ui/blocks/home/desktop/DesktopHeader.tsx";
import { HelmetMark } from "./blast-ui/Icons.tsx";
import styles from "./PublicPage.module.css";

/** Every page outside the app shell: documents, share cards, Telegram pairing and the fallback 404. It carries Home's
    palette, mark and theme menu without opening a wallet session. */
export function PublicPage({ children, nonce }: Readonly<{ children: ReactNode; nonce: string | null }>) {
  return (
    <BlastUiRoot nonce={nonce}>
      <HomeAppearance>
        <div className={styles.page} data-kit="">
          <header className={styles.bar}>
            <Link href="/" prefetch={false} aria-label="Blast home"><HelmetMark /></Link>
            <GuestSettings />
          </header>
          {children}
        </div>
      </HomeAppearance>
    </BlastUiRoot>
  );
}
