"use client";

import { useState } from "react";

import type { ColumnLayout } from "../launch-columns.ts";
import { ColumnLayouts } from "./ColumnLayouts.tsx";
import styles from "./example-home.module.css";

/** Catalog only: the picked layout lives here. */
export function ColumnLayoutsExample() {
  const [layout, setLayout] = useState<ColumnLayout>("row");
  return <div className={styles.end}><ColumnLayouts layout={layout} onLayout={setLayout} /></div>;
}
