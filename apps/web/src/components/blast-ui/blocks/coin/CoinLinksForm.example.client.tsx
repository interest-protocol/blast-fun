"use client";

import { useState } from "react";
import { CoinLinksForm, type CoinLinkField } from "./CoinLinksForm.tsx";

const FIELDS: readonly CoinLinkField[] = [
  { key: "site", label: "Website", placeholder: "meridian.finance", maxLength: 120, action: "Check the website link" },
  { key: "x_handle", label: "X", placeholder: "meridianfx", pre: "@", maxLength: 15, action: "Check the X name" },
  { key: "telegram", label: "Telegram", placeholder: "meridianfx", pre: "t.me/", maxLength: 32, action: "Check the Telegram name" },
  { key: "docs_url", label: "Docs", placeholder: "docs.meridian.finance", maxLength: 120, action: "Check the docs link" },
  { key: "audit_url", label: "Audit report", placeholder: "Link to the PDF or page", maxLength: 160, action: "Check the audit link" },
];

export function LinksExample({ site = "joey.fun", saving = false, message = "" }: Readonly<{ site?: string; saving?: boolean; message?: string }>) {
  const [values, setValues] = useState<Record<string, string>>({ site, x_handle: "joeyonsui", telegram: "", docs_url: "", audit_url: "" });
  const errors = { site: values.site && !values.site.includes(".") ? "That isn't a web address" : "" };
  return <CoinLinksForm fields={FIELDS} values={values} errors={errors} saving={saving} message={message}
    changed onChange={(key, value) => setValues((current) => ({ ...current, [key]: value }))} onSave={() => {}} />;
}
