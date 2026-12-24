import { isValidElement, type ReactNode } from "react";

import { withoutDiagnostic } from "#web/lib/errors.ts";
import { DiagnosticText } from "./DiagnosticText.tsx";

/** Both toast docks receive plain messages and formatted inline errors. Preserve rich receipts. */
export function toastCopy(content: ReactNode): ReactNode {
  const message = isValidElement<{ message: string }>(content) && content.type === DiagnosticText
    ? content.props.message
    : content;
  return typeof message === "string" ? withoutDiagnostic(message) : message;
}
