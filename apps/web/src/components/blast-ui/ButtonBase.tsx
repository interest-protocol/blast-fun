import { ActionButton } from "./kit/ActionButton.tsx";
import { actionClasses } from "./control-classes.ts";
import clsx from "clsx";
import type { ComponentPropsWithRef } from "react";

type ButtonBaseProps = Omit<ComponentPropsWithRef<"button">, "style"> & {
  look?: keyof typeof actionClasses;
};

/** Native semantics and ref for custom surfaces such as chart handles and list rows.
 * Standard actions use Button, which adds the control styles and pending state. */
export function ButtonBase({ look, ...props }: ButtonBaseProps) {
  return <ActionButton
    {...props}
    focusableDisabled={!props.disabled}
    type={props.type ?? "button"}
    className={look ? clsx(actionClasses[look], props.className) : props.className}
  />;
}
