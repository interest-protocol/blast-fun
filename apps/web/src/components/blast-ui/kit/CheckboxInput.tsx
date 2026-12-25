import type { ComponentPropsWithRef } from "react";
import clsx from "clsx";
import styles from "../Controls.module.css";

/** Keep native inputs usable without loading the interactive Base UI checkbox. */
export function CheckboxInput({ className, ...props }: Omit<ComponentPropsWithRef<"input">, "type" | "style">) {
  return <input {...props} type="checkbox" data-ui-checkbox="" className={clsx(styles.checkbox, className)} />;
}
