import toolbar from "./Toolbar.module.css";
import { FieldBoxInput } from "./Field.tsx";
import clsx from "clsx";
import type { ComponentPropsWithRef } from "react";
import { ControlChevron } from "../ControlChevron";
import { SelectControl } from "./SelectMenu.tsx";
import variants from "./FormFields.module.css";
import styles from "../Controls.module.css";

/** md 40 and lg 44 px tall; sm 32 beside small controls. */
type FieldSize = "sm" | "md" | "lg";

type InputProps = Omit<ComponentPropsWithRef<"input">, "type" | "size" | "style"> & {
  type?: "text" | "search" | "email" | "number" | "password" | "url" | "tel" | "datetime-local" | "time";
  size?: FieldSize;
  /** `display`: the value is the screen's hero (a coin name being bought), in the display face at 1.625rem. */
  variant?: "display";
  /** An open amount: no box, one line under the figure while it is typed. */
  line?: boolean;
};

export function TextField({ className, size = "md", type = "text", variant, ...props }: InputProps) {
  return <FieldBoxInput {...props} type={type} data-ui-input="" data-ui-size={size} className={clsx(styles.input, variant === "display" && variants.display, className)} />;
}

/** `resize`: vertical by default (as before); `none` for the boards' fixed composers and bios. */
export function TextArea({ className, resize = "vertical", ...props }: Omit<ComponentPropsWithRef<"textarea">, "style"> & { resize?: "vertical" | "none" }) {
  return <textarea {...props} data-ui-input="" data-ui-resize={resize === "none" ? "none" : undefined} className={clsx(styles.input, styles.textarea, className)} />;
}

export function SelectField({ className, size = "md", variant, ...props }: Omit<ComponentPropsWithRef<"select">, "size" | "style"> & { size?: FieldSize; variant?: "inline" | "toolbar" }) {
  return <span data-ui-select="" className={clsx(styles.selectField, variant === "inline" && variants.inline, className)}>
    <SelectControl {...props} data-ui-input="" data-ui-size={size} className={clsx(styles.input, styles.selectInput, variant === "toolbar" && toolbar.action)} />
    <ControlChevron />
  </span>;
}

/**
 * Currency signs, an icon, an input and supporting actions share one continuous focus
 * boundary. With a `size` the frame owns its height (md 40, the search field; lg 44, the
 * forms' field); without one it follows its input.
 */
export function FieldGroup({ className, size, variant, ...props }: Omit<ComponentPropsWithRef<"div">, "style"> & { size?: FieldSize; variant?: "amount" }) {
  return <div {...props} data-ui-field="" data-ui-size={size} data-ui-field-variant={variant} className={clsx(styles.fieldGroup, className)} />;
}

/** The browser owns file selection; selected files stay uncontrolled. */
export function FileField(props: Omit<ComponentPropsWithRef<"input">, "type" | "size" | "style" | "value" | "defaultValue">) {
  return <FieldBoxInput {...props} type="file" data-ui-file="" />;
}

/** The label owns the visible text and the group shares a name. */
export function RadioField(props: Omit<ComponentPropsWithRef<"input">, "type" | "style">) {
  return <FieldBoxInput {...props} type="radio" />;
}
