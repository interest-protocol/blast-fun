"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";

import { CloseIcon } from "#web/components/blast-ui/Icons.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { mainActionForm } from "#web/components/blast-ui/kit/main-action-form.ts";
import { invalidateAfter } from "#web/lib/query/invalidate.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import type { SocialWhyCreated } from "@blast/core/web/contracts/whys.ts";

import { useSocialViewer } from "../SignInGate";
import { whyPrompt } from "./post-model";
import { checkThesis, postLabel } from "./thesis-check.ts";
import { ThesisCard, ThesisCardTitle, ThesisField } from "./ThesisBox.tsx";
import { addWhy, addWhyFailureMessage } from "./why-client";
import styles from "./WhyComposer.module.css";

const signedOut = async () => null;

/**
 * "Add thesis" on the viewer's own commitment or claim inside its 24 hours. Collapsed it is the one button; open, the
 * thesis box. Enter posts; Escape closes and returns focus to the button. A posted thesis replaces the box at once.
 */
export function WhyComposer({ entryId, kind, onPosted }: Readonly<{
  entryId: string;
  kind: string;
  onPosted: (why: SocialWhyCreated) => void;
}>) {
  const viewer = useSocialViewer();
  const [open, setOpen] = useState<"pointer" | "keyboard" | null>(null);
  const [text, setText] = useState("");
  // The why's write (OA-38): its pending state is the "Posting…" flag, so nothing can leave it stuck.
  // Posted, a why joins its sale's theses and its author's profile tabs: those reads are stale.
  const client = useAppQueryClient();
  const write = useMutation(
    {
      mutationFn: (whyText: string) => addWhy({ getAccessToken: viewer.getAccessToken ?? signedOut }, entryId, whyText),
      onSuccess: (result) => {
        if (result.status === "ok") void invalidateAfter(client, { kind: "why" });
      },
    },
    client,
  );
  const posting = write.isPending;
  const [refusal, setRefusal] = useState<string | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const reopenFocus = useRef(false);

  useEffect(() => {
    if (open) field.current?.focus();
    else if (reopenFocus.current) {
      reopenFocus.current = false;
      opener.current?.focus();
    }
  }, [open]);

  if (!open) {
    return (
      <KitButton className={styles.add} onClick={(event) => setOpen(event.detail > 0 ? "pointer" : "keyboard")} ref={opener} size="xs">
        Add thesis
      </KitButton>
    );
  }

  const checked = checkThesis(text);

  function close() {
    reopenFocus.current = true;
    setOpen(null);
    setText("");
    setRefusal(null);
  }

  async function post() {
    if (!checked.text || posting) return;
    setRefusal(null);
    const result = await write.mutateAsync(checked.text).catch(() => ({ status: "error" }) as const);
    if (result.status === "ok") onPosted(result.body);
    else setRefusal(addWhyFailureMessage(result));
  }

  return (
    <form className={styles.box} aria-label="Post a thesis" data-pointer-reveal={open === "pointer" || undefined} data-why-box="" {...mainActionForm}>
      <ThesisCard head={<><ThesisCardTitle>{whyPrompt(kind)}</ThesisCardTitle><IconButton size="xs" aria-label="Cancel" onClick={close}><CloseIcon /></IconButton></>}>
        <ThesisField text={text} onText={(next) => { setText(next); setRefusal(null); }} label={whyPrompt(kind)} placeholder="Add a note"
          disabled={posting} failure={refusal} fieldRef={field} onSubmit={() => void post()} onEscape={close}
          action={<KitButton type="submit" size="lg" variant="primary" disabled={!checked.text} onClick={() => void post()} status={posting ? "busy" : "idle"}>{postLabel(checked.problem)}</KitButton>} />
      </ThesisCard>
    </form>
  );
}
