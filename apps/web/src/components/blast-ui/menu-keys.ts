import type { Menu } from "@base-ui/react/menu";

/** Keys that would start base-ui's typeahead: one printable character, no modifier (Space still presses the row). */
export const preventMenuTypeahead: NonNullable<Menu.Popup.Props["onKeyDown"]> = (event) => {
  if (event.key.length === 1 && event.key !== " " && !event.ctrlKey && !event.metaKey && !event.altKey) event.preventBaseUIHandler();
};
