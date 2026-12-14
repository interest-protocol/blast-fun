"use client";

import { useState, type ReactNode } from "react";
import { Collapsible } from "@base-ui/react/collapsible";
import { DisclosureButton } from "./Button";
import styles from "./Disclosure.module.css";

export function Disclosure({
  title,
  children,
  onOpenChange,
  keepMounted = false,
}: Readonly<{ title: string; children: ReactNode; keepMounted?: boolean; onOpenChange?: (open: boolean) => void }>) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible.Root open={open} onOpenChange={(next) => { setOpen(next); onOpenChange?.(next); }}>
      <Collapsible.Trigger render={<DisclosureButton aria-label={title} variant="ghost" size="lg">{title}</DisclosureButton>} className={styles.trigger} />
      <Collapsible.Panel keepMounted={keepMounted} className={styles.panel} inert={!open}>
        <div className={styles.content}>{children}</div>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
