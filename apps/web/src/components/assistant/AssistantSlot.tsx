"use client";

import dynamic from "next/dynamic";
import { createContext, use, type ReactNode } from "react";

import { viewerStoreKey } from "#web/components/social/sign-in-gate.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { usePublicPathname } from "#web/components/ui-libraries/use-public-pathname.ts";

const Assistant = dynamic(() => import("./Assistant.tsx").then((module) => module.Assistant), { ssr: false });
const AssistantOn = createContext(false);

/** `on` is the server's `BLAST_ASSISTANT_ENABLED`. */
export function AssistantProvider({ on, children }: Readonly<{ on: boolean; children: ReactNode }>) {
  return <AssistantOn value={on}>{children}</AssistantOn>;
}

/** Where the shell keeps the assistant. Its code loads for a signed-in account only, and another account starts a new chat. */
export function AssistantSlot({ accountId }: Readonly<{ accountId: string | null }>) {
  const on = use(AssistantOn);
  const { signedIn, signingOut, sessionIdentity, getAccessToken } = useSocialViewer();
  const pathname = usePublicPathname();
  // Nothing floats over the page where an agent's action is approved.
  if (!on || !signedIn || !accountId || signingOut || pathname.startsWith("/agent/")) return null;
  return <Assistant getAccessToken={getAccessToken} key={viewerStoreKey(signedIn, accountId, sessionIdentity)} />;
}
