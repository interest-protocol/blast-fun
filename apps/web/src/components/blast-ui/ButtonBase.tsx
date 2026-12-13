import { actionClasses } from "./control-classes.ts";
import clsx from "clsx";
import type { ComponentPropsWithRef, CSSProperties } from "react";

type ButtonBaseProps = Omit<ComponentPropsWithRef<"button">, "style"> & {
  look?: keyof typeof actionClasses;
  chargeLevel?: number;
};

/** Native semantics and ref for custom surfaces such as chart handles and list rows.
 * Standard actions use Button, which adds the control styles and pending state. */
export function ButtonBase({ look, chargeLevel, ...props }: ButtonBaseProps) {
  return <button
    {...props}
    style={chargeLevel === undefined ? undefined : { "--feel-level": chargeLevel } as CSSProperties}
    type={props.type ?? "button"}
    className={look ? clsx(actionClasses[look], props.className) : props.className}
  />;
}
