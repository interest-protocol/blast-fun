"use client";

import { useState } from "react";

import { addColumn, type LaunchColumn } from "../launch-columns.ts";
import { AddColumn } from "./AddColumn.tsx";
import styles from "./example-home.module.css";

/** Catalog only: the board's lists live here, so a press takes one off the menu. */
export function AddColumnExample({ initialColumns }: Readonly<{ initialColumns: readonly LaunchColumn[] }>) {
  const [columns, setColumns] = useState(initialColumns);
  return <div className={styles.end}><AddColumn columns={columns} onAdd={(column) => setColumns((now) => addColumn(now, column))} /></div>;
}
