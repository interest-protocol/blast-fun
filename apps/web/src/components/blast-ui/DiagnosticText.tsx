import { isValidElement, type ReactNode } from "react";

import { splitDiagnostic } from "#web/lib/errors.ts";

/**
 * An error as people read it: the sentence, then its code (`Code:
 * launch_failed.`) on a quieter line of its own (`.err-code`). Inline errors can use this for support (docs/errors.md).
 */
export function DiagnosticText({ message }: Readonly<{ message: string }>) {
  const { text, detail } = splitDiagnostic(message);
  return <>{text}{detail !== null ? <span className="err-code">{` ${detail}`}</span> : null}</>;
}

/**
 * Under a title that already says what failed (a draft that couldn't load):
 * only the code line (`Code: …. Reference: ….`) when the sentence is the
 * screen's `generic` one, which would repeat the title (TS-2); a sentence that
 * says more (the account could not load, a code's own copy) stays above it.
 */
export function DiagnosticCode({ message, generic }: Readonly<{ message: string; generic: string }>) {
  const { text, detail } = splitDiagnostic(message);
  if (text && text !== generic) return <DiagnosticText message={message} />;
  return detail !== null ? <span className="err-code">{detail}</span> : null;
}

/** Both toast docks receive plain messages and formatted inline errors. Preserve rich receipts. */
export function toastCopy(content: ReactNode): ReactNode {
  const message = isValidElement<{ message: string }>(content) && content.type === DiagnosticText
    ? content.props.message
    : content;
  // A pending withdrawal can have a transaction digest after the diagnostic.
  return typeof message === "string" ? message.replace(/ Code: [\w/]+\.(?: Reference: [\w-]+\.)?/g, "") : message;
}
