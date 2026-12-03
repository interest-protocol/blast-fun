import type { KitExample } from "./catalog/example.ts";
import { KitDialog, KitDialogBack, KitDialogHeader, KitDialogPopup } from "./KitDialog.tsx";
import styles from "./KitDialog.example.module.css";

const examples: KitExample[] = [
  {
    // The desktop Swap dialog's head, opened with no coin picked.
    id: "dialog-swap",
    title: "Swap dialog",
    frame: "desktop",
    height: 900,
    render: () => (
      <KitDialog defaultOpen>
        <KitDialogPopup className={styles.swap}>
          <KitDialogHeader className={styles.swapHead} title={<span className="sc-interp">Swap</span>} />
        </KitDialogPopup>
      </KitDialog>
    ),
  },
  {
    // A step inside the Swap dialog (picking a coin): the back chevron before the title.
    id: "dialog-swap-back",
    title: "Swap dialog, back",
    frame: "desktop",
    height: 900,
    render: () => (
      <KitDialog defaultOpen>
        <KitDialogPopup className={styles.swap}>
          <KitDialogHeader className={styles.swapHead} back={<KitDialogBack />} title={<span className="sc-interp">Pay with</span>} />
        </KitDialogPopup>
      </KitDialog>
    ),
  },
];

export default examples;
