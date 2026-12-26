"use client";
import { WalletAddressField } from "./WalletAddressField.tsx";
import { draft } from "./example-data.ts";

const form = (wallet: string | null) => ({ draft, wallet: { wallet }, update() {}, touch() {}, issue: null });

export function PlainAddressField() {
  return <WalletAddressField field="beneficiary" label="Recipient" help="Wallet that receives the tokens" form={form(null)} />;
}

export function PermanentAddressField() {
  return <WalletAddressField field="beneficiary" label="Recipient wallet" permanent="Recipient can’t be changed"
    help="Only this wallet can ever claim these coins. Check it before you continue." form={form(draft.beneficiary)} />;
}
