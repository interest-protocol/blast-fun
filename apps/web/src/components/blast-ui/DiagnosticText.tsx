import { splitDiagnostic } from "#web/lib/errors.ts";

/**
 * An error as people read it: the sentence alone. Its code and reference (`Code: launch_failed.`) stay on the
 * element as `data-diagnostic`, where a support check or browser capture reads them (docs/errors.md).
 */
export function DiagnosticText({ message }: Readonly<{ message: string }>) {
  const { text, detail } = splitDiagnostic(message);
  return detail === null ? <>{text}</> : <span data-diagnostic={detail}>{text}</span>;
}

/**
 * The line under a failure title that already says what the caller's `generic` sentence says: any other sentence
 * (a service's "Too many requests…") stays, the repeated one is only its hidden code.
 */
export function DiagnosticCode({ message, generic }: Readonly<{ message: string; generic: string }>) {
  const { text, detail } = splitDiagnostic(message);
  if (text && text !== generic) return <DiagnosticText message={message} />;
  return detail === null ? null : <span data-diagnostic={detail} hidden />;
}
