"use client";

import { useState } from "react";
import { CoinEditForm } from "./CoinEditForm.tsx";

export function EditExample({ pending = false, status = "", failed = false, logo }: Readonly<{ pending?: boolean; status?: string; failed?: boolean; logo?: "uploading" | "refused" }>) {
  const [draft, setDraft] = useState({ name: "Joey", description: "The puppy on Sui.", iconUrl: "" });
  const [saved, save] = useState(false);
  const note = saved ? "Preview saved." : pending ? "Check the previous transaction before editing again." :
    failed ? "Couldn’t save changes." : "Preview only. No wallet required.";
  return <CoinEditForm draft={draft} setDraft={next => { save(false); setDraft(next); }} symbol="JOEY"
    logo={{ preview: null, uploading: logo === "uploading", error: logo === "refused" ? "Use an image under 10 MB." : "", onPick: () => {} }} problem={draft.name.trim() ? null : { field: "name", action: "Enter a coin name" }} changed={!saved} pending={pending} status={status}
    note={note} onSave={() => save(true)} />;
}
