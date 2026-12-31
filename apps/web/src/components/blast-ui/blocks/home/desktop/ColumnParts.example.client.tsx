"use client";

import { useState } from "react";

import { NO_PARTS, type LaunchColumn } from "../launch-columns.ts";
import { ColumnPartsPopover } from "./ColumnParts.tsx";
import styles from "./example-home.module.css";

/** Catalog only: what is left out lives here, and "Use for all columns" goes quiet once pressed. */
export function ColumnPartsExample({ column }: Readonly<{ column: LaunchColumn }>) {
  const [hidden, setHidden] = useState(NO_PARTS);
  const [all, setAll] = useState(NO_PARTS);
  return <div className={styles.end}><ColumnPartsPopover column={column} hidden={hidden} onAll={hidden.join() === all.join() ? undefined : () => setAll(hidden)} onHidden={setHidden} /></div>;
}
