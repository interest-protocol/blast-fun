"use client";

import { useState } from "react";

import type { ColumnLayout, LaunchColumn } from "../launch-columns.ts";
import { BoardLayout } from "./BoardLayout.tsx";
import styles from "./example-home.module.css";

const BLAST: readonly LaunchColumn[] = ["new", "graduating", "graduated"];

/** Catalog only: the board's columns and how they stand live here. */
export function BoardLayoutExample({ initialColumns = BLAST }: Readonly<{ initialColumns?: readonly LaunchColumn[] }>) {
  const [columns, setColumns] = useState(initialColumns);
  const [layout, setLayout] = useState<ColumnLayout>("row");
  return <div className={styles.end}><BoardLayout changed={columns.join() !== BLAST.join()} columns={columns} layout={layout} onColumns={setColumns} onLayout={setLayout} onReset={() => setColumns(BLAST)} /></div>;
}
