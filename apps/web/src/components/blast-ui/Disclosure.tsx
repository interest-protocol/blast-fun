"use client";

import { useState, type ReactNode } from "react";
import { Collapsible } from "@base-ui/react/collapsible";
import { DisclosureButton } from "./kit/DisclosureButton.tsx";
import styles from "./Disclosure.module.css";

export function Disclosure({
  title,
  value,
  children,
  defaultOpen = false,
  onOpenChange,
  keepMounted = false,
  size = "lg",
  flush = false,
}: Readonly<{
  title: string;
  /** The one fact at the row's end: "Risk" and "High". The label steps back beside it. */
  value?: ReactNode;
  children: ReactNode; keepMounted?: boolean; onOpenChange?: (open: boolean) => void;
  /** For a link that leads to what is in it. */
  defaultOpen?: boolean;
  /** `md`: a quieter row for secondary facts inside a card, such as payout rules. */
  size?: "md" | "lg";
  /** No side padding: the label, the chevron and the content line up with the card's own rows above. */
  flush?: boolean;
}>) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Collapsible.Root open={open} onOpenChange={(next) => { setOpen(next); onOpenChange?.(next); }}>
      <Collapsible.Trigger render={value == null
        ? <DisclosureButton aria-label={title} variant="ghost" size={size}>{title}</DisclosureButton>
        : <DisclosureButton variant="ghost" size={size}><span className={styles.label}>{title}</span> <span className={styles.value}>{value}</span></DisclosureButton>} className={styles.trigger} data-flush={flush || undefined} />
      <Collapsible.Panel keepMounted={keepMounted} className={styles.panel} inert={!open}>
        <div className={styles.content} data-flush={flush || undefined}>{children}</div>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
