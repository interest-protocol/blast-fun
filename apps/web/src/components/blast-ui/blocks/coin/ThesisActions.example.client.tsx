"use client";

import { ThesisActions } from "./ThesisActions.tsx";

const noop = () => undefined;
const copied = () => Promise.resolve(true);

/** Thesis actions with working handlers; handlers are functions, so they live on the client. */
export function ThesisActionsExample({ report, own = false }: Readonly<{
  report?: "reader" | "visitor";
  own?: boolean;
}>) {
  const reports = { reader: { onReport: noop }, visitor: { signInHref: "/sign-in", onSignIn: noop } } as const;
  return <ThesisActions onCopyLink={copied} report={report ? reports[report] : undefined} onDelete={own ? noop : undefined} />;
}
