import type { KitExample } from "./catalog/example.ts";
import { Chip, ChipGroup } from "./Chip.tsx";
import styles from "./Chip.example.module.css";
import { Glass } from "./Glass.tsx";

const scopes = [
  { value: "all", label: "All" },
  { value: "blast", label: "Blast" },
  { value: "sui", label: "Sui" },
] as const;

const sorts = [
  { value: "trending", label: "Trending" },
  { value: "gainers", label: "Gainers" },
  { value: "volume", label: "Volume" },
  { value: "mcap", label: "Market cap" },
  { value: "new", label: "Newest" },
] as const;

const examples: KitExample[] = [
  {
    // The desktop board's Trending coin scope.
    id: "chip-scope-desktop",
    title: "Chip group (coin scope)",
    frame: "desktop",
    height: 80,
    render: () => (
      <div className={styles.scopeSpot}>
        <ChipGroup aria-label="Coins" className={styles.row} options={scopes} />
      </div>
    ),
  },
  {
    // Sort on the phone filter sheet.
    id: "chip-sort-phone",
    title: "Chip group that wraps (sort)",
    frame: "phone",
    height: 160,
    render: () => (
      <Glass className={styles.sheet} weight="thick">
        <ChipGroup
          aria-label="Sort by"
          className={styles.wrap}
          options={sorts}
        />
      </Glass>
    ),
  },
  {
    id: "chip-toggles",
    title: "Toggle chips (lane filter)",
    frame: "desktop",
    height: 80,
    render: () => (
      <div className={styles.pad}>
        <div className={styles.lane} role="group" aria-label="Age">
          <Chip num pressed>
            5m
          </Chip>
          <Chip num pressed={false}>
            1h
          </Chip>
          <Chip num pressed={false}>
            24h
          </Chip>
        </div>
      </div>
    ),
  },
];

export default examples;
