"use client";

import Link from "next/link";
import type { ComponentPropsWithRef, ReactNode } from "react";

import { CopyButton } from "../../CopyButton";
import styles from "./CoinRow.module.css";

/**
 * A coin's list row: mark, two lines (name, then its facts), figures at the end, and one action
 * that shows on hover at the far right (always shown on a phone). The name is the row's link and
 * stretches over the whole row; the small buttons and links inside sit above it, so each stays a
 * real control. Pages compose the parts and feed them data; the row fetches nothing.
 * Import the parts as one namespace: `import * as CoinRow from ".../CoinRow.tsx"`.
 */
export function Root({ className, children, ...props }: ComponentPropsWithRef<"li">) {
  return <li {...props} className={className ? `${styles.row} ${className}` : styles.row} data-slot="coin-row">{children}</li>;
}

/** Name and facts, stacked. */
export function Main({ children }: Readonly<{ children: ReactNode }>) {
  return <span className={styles.main} data-slot="coin-row-main">{children}</span>;
}

/** Line one: the name link, then its marks (copy, verified, HOT). */
export function Title({ children }: Readonly<{ children: ReactNode }>) {
  return <span className={styles.title} data-slot="coin-row-title">{children}</span>;
}

/** The row's link: a ticker (bold) or a coin's name. It covers the whole row. */
export function Name({ href, children, variant = "ticker" }: Readonly<{ href: string; children: ReactNode; variant?: "ticker" | "name" }>) {
  return <Link className={styles.name} data-slot="coin-row-name" data-variant={variant} href={href} prefetch={false}>{children}</Link>;
}

/** Line two: small muted facts (price, age, links). */
export function Sub({ children }: Readonly<{ children: ReactNode }>) {
  return <span className={styles.sub} data-slot="coin-row-sub">{children}</span>;
}

/** The figures at the end: market cap over its change. */
export function End({ children }: Readonly<{ children: ReactNode }>) {
  return <span className={styles.end} data-slot="coin-row-end">{children}</span>;
}

/** The row's one action, at the far right over the end on hover or focus (always shown on a phone). */
export function Action({ children }: Readonly<{ children: ReactNode }>) {
  return <span className={styles.action} data-slot="coin-row-action">{children}</span>;
}

/** Copies the coin's full address; the glyph turns into a green check, and a refused clipboard says so. */
export function Copy({ value, label }: Readonly<{ value: string; label: string }>) {
  return <CopyButton className={styles.copy} failureMessage="Copying is blocked here. Open the coin to copy its address." label={label} onCopy={() => navigator.clipboard.writeText(value).then(() => true)} />;
}

