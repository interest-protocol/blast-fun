"use client";

import { ErrorFallback } from "#web/components/ErrorFallback.tsx";

const failure = new Error("fixture");
const reported = Object.assign(new Error("fixture"), { digest: "3141592653" });

/** A page that failed: in the browser it has no reference, on the server it carries one for support. */
export function PageError({ reference = false }: Readonly<{ reference?: boolean }>) {
  return <ErrorFallback error={reference ? reported : failure} retry={() => undefined} />;
}
