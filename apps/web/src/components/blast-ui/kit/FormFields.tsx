import toolbar from "./Toolbar.module.css";
import { FieldBoxInput } from "./Field.tsx";
import clsx from "clsx";
import type { ComponentPropsWithRef } from "react";
import type { ControlSize } from "../Button";
import { ControlChevron } from "../ControlChevron";
import variants from "./FormFields.module.css";
import styles from "../Controls.module.css";

type InputProps = Omit<ComponentPropsWithRef<"input">, "type" | "size" | "style"> & {
  type?: "text" | "search" | "email" | "number" | "password" | "url" | "tel" | "datetime-local" | "time";
  size?: ControlSize;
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

export function SelectField({ className, size = "md", variant, ...props }: Omit<ComponentPropsWithRef<"select">, "size" | "style"> & { size?: ControlSize; variant?: "inline" | "toolbar" | "field" }) {
  return <span data-ui-select="" className={clsx(styles.selectField, variant === "inline" && variants.inline, className)}>
    <select {...props} data-ui-input="" data-ui-size={size} className={clsx(styles.input, styles.selectInput, variant === "toolbar" && toolbar.action, variant === "field" && toolbar.field)} />
    <ControlChevron />
  </span>;
}

/**
 * Currency signs, an icon, an input and supporting actions share one continuous focus
 * boundary. With a `size` the frame owns its height (md 40, the search field; lg 44, the
 * forms' field with a Max action); without one it follows its input. A trailing Button
 * is the board's Max: 32px, inset evenly from the frame's end.
 */
export function FieldGroup({ className, size, variant, ...props }: Omit<ComponentPropsWithRef<"div">, "style"> & { size?: ControlSize; variant?: "amount" }) {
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
