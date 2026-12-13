import { Button } from "#web/components/blast-ui/Button.tsx";
import { DiagnosticCode } from "#web/components/blast-ui/DiagnosticText.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { diagnosticMessage, splitDiagnostic } from "#web/lib/errors.ts";

export function ClaimsLoadError({ title, message, retry, compact }: Readonly<{
  title: string;
  message?: string;
  retry?: () => void;
  compact?: boolean;
}>) {
  const diagnostic = message ?? diagnosticMessage(title);
  return <EmptyState action={retry ? <Button onClick={retry}>Try again</Button> : null}
    compact={compact} heading={compact ? 3 : undefined} role="alert" title={title}>
    <DiagnosticCode message={diagnostic} generic={splitDiagnostic(diagnostic).text} />
  </EmptyState>;
}
