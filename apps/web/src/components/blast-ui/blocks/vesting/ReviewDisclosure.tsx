"use client";

import { useId, useState } from "react";
import type { ReactNode } from "react";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import styles from "#web/components/blast-ui/blocks/vesting/CreationReview.module.css";

export function ReviewDisclosure({ label, ariaLabel, className = styles.disclosure, children }: Readonly<{
  label: ReactNode;
  ariaLabel?: string;
  className?: string;
  children: ReactNode;
}>) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  return <div className={className}>
    <DisclosureButton variant="ghost" type="button" className={styles.disclosureTrigger}
      aria-label={ariaLabel} aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)}>
      {label}
    </DisclosureButton>
    <div id={panel} className={styles.disclosureContent} hidden={!open}>{children}</div>
  </div>;
}
