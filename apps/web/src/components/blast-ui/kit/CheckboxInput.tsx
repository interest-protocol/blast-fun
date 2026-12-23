import type { ComponentPropsWithRef } from "react";
import clsx from "clsx";
import styles from "../Controls.module.css";

/** Keep native inputs usable without loading the interactive Base UI checkbox. */
export function CheckboxInput({ className, look, ...props }: Omit<ComponentPropsWithRef<"input">, "type" | "style"> & { look?: "native" }) {
  const styled = look !== "native";
  return <input {...props} type="checkbox" data-ui-checkbox={styled ? "" : undefined} className={clsx(styled && styles.checkbox, className) || undefined} />;
}
