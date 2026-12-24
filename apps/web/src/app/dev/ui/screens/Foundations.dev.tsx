"use client";

import { useLayoutEffect, useRef, useState } from "react";

import { LaneExample } from "#web/components/blast-ui/blocks/home/desktop/example-lanes.tsx";
import { RowsExample } from "#web/components/blast-ui/blocks/home/phone/example-phone-lists.tsx";

import { capturedLanes } from "./home-snapshot.dev.tsx";
import styles from "./screens.module.css";

const colors = ["bg", "card", "ink", "market-detail", "pink-text", "up", "down"] as const;
const coins = capturedLanes[0]![2].slice(0, 2);
const rows = coins.map((coin) => ({ coin, lane: "new" as const }));

type Measured = readonly [label: string, size: string, line: string, weight: string];

function TypeSample({ phone = false }: Readonly<{ phone?: boolean }>) {
  const block = useRef<HTMLDivElement>(null);
  const [values, setValues] = useState<readonly Measured[]>([]);
  useLayoutEffect(() => {
    const node = block.current;
    if (!node) return;
    const labels = [
      ["Lane", ".lane-h"], ["Ticker", phone ? ".lr-tk" : ".lr2-l1 > b"],
      ["Market cap", ".lr-mc"], ["24h change", ".k-delta"], ["Details", ".k-row-sub"],
    ] as const;
    const measure = () => setValues(labels.flatMap(([label, selector]) => {
      const element = node.querySelector(selector);
      if (!element) return [];
      const css = getComputedStyle(element);
      return [[label, css.fontSize, css.lineHeight, css.fontWeight] as const];
    }));
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [phone]);
  return (
    <section className={styles.typeSample}>
      <h3>{phone ? "Phone" : "Desktop"}</h3>
      <div ref={block}>
        {phone ? <RowsExample rows={rows} /> : <LaneExample coins={coins} lane="new" title="New" />}
      </div>
      <table className={styles.typeTable}>
        <colgroup><col className={styles.roleColumn} /><col /><col /><col /></colgroup>
        <thead><tr>{["Role", "Size", "Line", "Weight"].map((title) => <th key={title}>{title}</th>)}</tr></thead>
        <tbody>
          {values.map(([label, size, line, weight]) => (
            <tr key={label}><td>{label}</td><td>{size}</td><td>{line}</td><td>{weight}</td></tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** The active theme tokens and the typography measured from the real desktop and phone rows. */
export function FoundationsHome() {
  return (
    <div className={styles.foundations}>
      <h2>Home theme and type</h2>
      <p>Open the light frame to compare themes. Sizes and weights below are measured from the rendered rows.</p>
      <div className={styles.swatches}>
        {colors.map((token) => (
          <div key={token}>
            <div className={styles.swatch} data-token={token} />
            <code className={styles.tokenName}>--{token}</code>
          </div>
        ))}
      </div>
      <div className={styles.typeSamples}>
        <TypeSample />
        <TypeSample phone />
      </div>
    </div>
  );
}
