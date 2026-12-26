import { ActionButton } from "./kit/ActionButton.tsx";
import type { ComponentPropsWithRef } from "react";

/** Native semantics and ref for a custom surface, such as a chart handle or a list row. A standard action is `KitButton`. */
export function ButtonBase(props: Omit<ComponentPropsWithRef<"button">, "style">) {
  return <ActionButton {...props} focusableDisabled={!props.disabled} type={props.type ?? "button"} />;
}
