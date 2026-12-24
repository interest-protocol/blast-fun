import type { KitExample } from "./catalog/example.ts";
import { KitDialog, KitDialogHeader } from "./KitDialog.tsx";
import { KitScreenPopup } from "./KitScreenPopup.tsx";

const examples: KitExample[] = [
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
