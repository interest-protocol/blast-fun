import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import type { KitExample } from "./catalog/example.ts";
import { CheckIcon, PlusIcon, SwapIcon } from "../Icons.tsx";
import styles from "./KitButton.example.module.css";
import { KitButton, KitButtonLink, KitReloadLink } from "./KitButton.tsx";

const examples: KitExample[] = [
  {
    // The desktop board's header: Launch, a link dressed as the primary action.
    id: "kitbutton-launch",
    title: "Primary link with hotkey (Launch)",
    frame: "desktop",
    height: 80,
    render: () => (
      <div className={styles.header}>
        <KitButtonLink
          aria-keyshortcuts="L"
          hotkey="L"
          href="/launch"
          icon={<PlusIcon strokeWidth={2.2} className="k-ico" />}
          size="sm"
          variant="primary"
        >
          <span>Launch</span>
        </KitButtonLink>
      </div>
    ),
  },
  {
    // The desktop bottom bar's Swap.
    id: "kitbutton-line",
    title: "Line, extra small, with hotkey (Swap)",
    frame: "desktop",
    height: 80,
    render: () => (
      <div className={styles.dock}>
        <KitButton
          aria-haspopup="dialog"
          aria-keyshortcuts="S"
          className={kitSlots.bridgeSwap}
          hotkey="S"
          icon={<SwapIcon />}
          size="xs"
          variant="line"
        >
          Swap
        </KitButton>
      </div>
    ),
  },
  {
    id: "kitbutton-reload",
    title: "Load a page that failed again",
    frame: "both",
    height: 80,
    render: () => <div className={styles.row}><KitReloadLink href="/dev/ui">Try again</KitReloadLink></div>,
  },
  {
    // A quiet link to a page: a trader's profile, a schedule on the explorer.
    id: "kitbutton-text-link",
    title: "Text link",
    frame: "both",
    height: 80,
    render: () => <div className={styles.row}><KitButtonLink href="/leaderboard" size="sm" variant="text">Profile</KitButtonLink></div>,
  },
  {
    id: "kitbutton-variants",
    title: "Default, primary, line, text",
    frame: "both",
    height: 80,
    render: () => (
      <div className={styles.row}>
        <KitButton>Reset</KitButton>
        <KitButton variant="primary">Apply</KitButton>
        <KitButton variant="line">Deposit</KitButton>
        <KitButton variant="text">Reset</KitButton>
      </div>
    ),
  },
  {
    id: "kitbutton-xl-done",
    title: "Extra large with icon (Done)",
    frame: "phone",
    height: 80,
    render: () => (
      <div className={styles.row}>
        <KitButton block icon={<CheckIcon strokeWidth={2.2} />} size="xl" variant="primary">
          Done
        </KitButton>
      </div>
    ),
  },
  {
    id: "kitbutton-busy",
    title: "Busy",
    frame: "both",
    height: 80,
    render: () => (
      <div className={styles.row}>
        <KitButton size="xl" status="busy" variant="primary">
          <span className="num">Buy</span>
        </KitButton>
      </div>
    ),
  },
  {
    id: "kitbutton-done",
    title: "Done (green check)",
    frame: "both",
    height: 80,
    render: () => (
      <div className={styles.row}>
        <KitButton size="xl" status="done" variant="primary">
          <span className="num">Bought</span>
        </KitButton>
      </div>
    ),
  },
  {
    id: "kitbutton-disabled",
    title: "Unavailable (focusable)",
    frame: "both",
    height: 80,
    render: () => (
      <div className={styles.row}>
        <KitButton aria-disabled size="xl" variant="primary">
          Buy
        </KitButton>
        <KitButton aria-disabled size="sm" variant="text">
          Reset
        </KitButton>
      </div>
    ),
  },
];

export default examples;
