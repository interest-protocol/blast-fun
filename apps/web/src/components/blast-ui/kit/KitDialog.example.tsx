import type { KitExample } from "./catalog/example.ts";
import { BackButton } from "../PageBack.tsx";
import { KitDialog, KitDialogHeader, KitDialogPopup, KitScreenPopup } from "./KitDialog.tsx";

const examples: KitExample[] = [
  {
    // A dialog only a desktop has, such as the hotkeys. A window for every screen is a `KitWindow`.
    id: "dialog-swap",
    title: "Desktop dialog",
    frame: "desktop",
    height: 900,
    render: () => (
      <KitDialog defaultOpen>
        <KitDialogPopup>
          <KitDialogHeader title="Hotkeys" />
        </KitDialogPopup>
      </KitDialog>
    ),
  },
  {
    // A step inside the dialog: the back chevron before the title.
    id: "dialog-swap-back",
    title: "Desktop dialog, back",
    frame: "desktop",
    height: 900,
    render: () => (
      <KitDialog defaultOpen>
        <KitDialogPopup>
          <KitDialogHeader back={<BackButton />} title="Pay with" />
        </KitDialogPopup>
      </KitDialog>
    ),
  },
  {
    // A view that takes the whole window, on a phone too.
    id: "dialog-screen",
    title: "Whole-window dialog",
    frame: "both",
    height: 400,
    render: () => (
      <KitDialog defaultOpen>
        <KitScreenPopup aria-label="Board">
          <KitDialogHeader title="Board" />
        </KitScreenPopup>
      </KitDialog>
    ),
  },
];

export default examples;
