import { useEffect, useState } from "react";

import { SIGN_IN_GIVEN_UP_EVENT } from "../sign-in-draft.ts";

/** Who the page says is signed in. `name` is null while the account could not be read: only its session is known. */
type Owner = Readonly<{ session: string; name: string | null }>;
type Viewer = Readonly<{ signedIn: boolean; sessionPending?: boolean; sessionIdentity?: string; callsign: string | null }>;
/** `owner`: null for a visitor, undefined until the page knows. `asked`: the visitor pressed this form's own sign-in, and its sheet has not closed without an account since. */
type Form = Readonly<{ owner: Owner | null | undefined; count: number; asked: boolean }>;

/** Whether the form someone filled goes on for `owner`. */
function carriesOn({ owner: before, asked }: Form, owner: Owner | null): boolean {
  if (before === undefined) return true;
  if (before === null || owner === null) return before === owner || asked;
  return before.session === owner.session && (before.name === null || owner.name === null || before.name === owner.name);
}

function formOf(form: Form, viewer: Viewer): Form {
  if (viewer.sessionPending) return form;
  const owner = viewer.signedIn ? { session: viewer.sessionIdentity ?? "", name: viewer.callsign } : null;
  if (!carriesOn(form, owner)) return { owner, count: form.count + 1, asked: false };
  const before = form.owner;
  // Nothing new: the same visitor or account, or one whose name could not be read this time.
  if (before !== undefined && before?.session === owner?.session && (owner === null || owner.name === null || owner.name === before?.name)) return form;
  return { owner, count: form.count, asked: false };
}

/**
 * Whose trade form this is, as the key it is drawn under: a new key is an empty form. What is typed stays
 * - until the page knows who is signed in, and for that first answer;
 * - when the account of the same session gets its name after a failed read;
 * - when a visitor signs in from the form itself.
 * Another account, a sign-out or a sign-in from elsewhere starts over. Only the coins and the amount stay: the price is
 * asked again for each viewer, and a press belongs to one wallet.
 */
export function useFormOwner(viewer: Viewer) {
  const [held, setForm] = useState<Form>({ owner: undefined, count: 0, asked: false });
  useEffect(() => {
    const giveUp = () => setForm((current) => current.asked ? { ...current, asked: false } : current);
    document.addEventListener(SIGN_IN_GIVEN_UP_EVENT, giveUp);
    return () => document.removeEventListener(SIGN_IN_GIVEN_UP_EVENT, giveUp);
  }, []);
  const form = formOf(held, viewer);
  if (form !== held) setForm(form);
  return { owner: String(form.count), signInAsked: form.asked, askSignIn: () => setForm((current) => ({ ...current, asked: current.owner === null })) };
}
