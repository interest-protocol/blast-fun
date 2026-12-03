import type { KitExample } from "./catalog/example.ts";
import { SendExample } from "./Field.example.client.tsx";
import styles from "./Field.example.module.css";
import { FieldBox, FieldBoxInput, FieldGroup, FieldInput } from "./Field.tsx";
import { Glass } from "./Glass.tsx";
import { SearchIcon } from "./icons.tsx";
import { KeyChip } from "./KeyChip.tsx";

const examples: KitExample[] = [
  {
    // The desktop filter popover's market cap range.
    id: "field-range-desktop",
    title: "Labelled fields (Min and Max)",
    frame: "desktop",
    height: 140,
    render: () => (
      <Glass className={styles.panel} solid weight="thick">
        <div className={styles.range}>
          <FieldGroup htmlFor="field-mc-min" label="Min" tone="soft">
            <FieldInput
              autoComplete="off"
              id="field-mc-min"
              inputMode="decimal"
              num
              placeholder="e.g. 10K, 1M"
              size="md"
            />
          </FieldGroup>
          <FieldGroup htmlFor="field-mc-max" label="Max" tone="soft">
            <FieldInput
              autoComplete="off"
              id="field-mc-max"
              inputMode="decimal"
              num
              placeholder="e.g. 10K, 1M"
              size="md"
            />
          </FieldGroup>
        </div>
      </Glass>
    ),
  },
  {
    // The desktop header's search.
    id: "field-search-desktop",
    title: "Field with icon and hotkey (search)",
    frame: "desktop",
    height: 140,
    render: () => (
      <>
        <header className={`bar ${styles.deskBar}`} />
        <div className={styles.searchSpot}>
          <FieldBox className={styles.search} size="md">
            <SearchIcon />
            <FieldBoxInput
              aria-keyshortcuts="/"
              aria-label="Search coins, people and posts"
              autoComplete="off"
              placeholder="Search coins, people"
              spellCheck={false}
            />
            <KeyChip className={styles.key}>/</KeyChip>
          </FieldBox>
        </div>
      </>
    ),
  },
  {
    id: "field-amount-send",
    title: "Amount with presets (send)",
    frame: "phone",
    height: 300,
    render: () => (
      <div className={styles.pad}>
        <SendExample />
      </div>
    ),
  },
];

export default examples;
