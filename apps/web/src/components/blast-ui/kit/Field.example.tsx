import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import type { KitExample } from "./catalog/example.ts";
import { SendExample, TradePresetsExample } from "./Field.example.client.tsx";
import styles from "./Field.example.module.css";
import { AmountOutput, FieldBox, FieldBoxInput, FieldGroup, FieldInput } from "./Field.tsx";
import { Glass } from "./Glass.tsx";
import { CoinCaretIcon, SearchIcon } from "./icons.tsx";
import { KeyChip } from "./KeyChip.tsx";
import { KitButton } from "./KitButton.tsx";

const examples: KitExample[] = [
  { id: "field-trade-presets", title: "Toolbar amount presets", frame: "both", render: () => <TradePresetsExample /> },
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
        <header className={clsx("bar", styles.deskBar)} />
        <div className={styles.searchSpot}>
          <FieldBox className={styles.search} size="md">
            <SearchIcon />
            <FieldBoxInput
              aria-keyshortcuts="/"
              aria-label="Search coins, people and theses"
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
  {
    id: "field-amount-quote",
    title: "Quoted amount that fits (a short and a 17-digit quote)",
    frame: "phone",
    height: 360,
    render: () => (
      <div className={clsx(styles.pad, styles.quotes)}>
        {["99.87", "0.12345678912345678"].map((value) => (
          <AmountOutput fit key={value} label="To" sub={<span>≈ $99.87</span>} trailing={<QuoteCoin />} value={value} />
        ))}
      </div>
    ),
  },
];

/** The Bridge and Swap coin picker's shape, beside the quote. */
function QuoteCoin() {
  return (
    <KitButton aria-label="Change coin" className={kitSlots.coin}>
      <span className="k-tile">U</span>
      <b>USDC</b>
      <CoinCaretIcon />
    </KitButton>
  );
}

export default examples;
