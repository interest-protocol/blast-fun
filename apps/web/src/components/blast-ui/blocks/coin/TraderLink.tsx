"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ButtonBase } from "../../ButtonBase.tsx";
import { useWalletFilter } from "./inspect-wallet.ts";

/**
 * A trader's name, wherever a coin page lists people. On a coin page a press opens that trader beside the chart, and a
 * second press closes them. Elsewhere, and for someone whose wallet is not known, it is a link to their own page.
 */
export function TraderLink({ address, name, href, title, className, children }: Readonly<{
  address: string | null | undefined;
  /** How the open trader is called: their name, or the short address. */
  name: string;
  href: string | null;
  title?: string;
  className?: string;
  children: ReactNode;
}>) {
  const inspect = useWalletFilter(address);
  if (inspect && address) {
    const wallet = address.toLowerCase();
    return <ButtonBase className={className} title={title} aria-expanded={inspect.address === wallet} onClick={() => inspect.select(wallet, name)}>{children}</ButtonBase>;
  }
  return href ? <Link className={className} href={href} prefetch={false} title={title}>{children}</Link> : <span className={className} title={title}>{children}</span>;
}
