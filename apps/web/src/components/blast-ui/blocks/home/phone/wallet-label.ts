import { totalNote, UNAVAILABLE_NOTE } from "../../../portfolio.ts";
import type { PhoneWallet } from "./PhoneHeader.tsx";

/** "Portfolio $14,251, up 1% over 24 hours": the pill's spoken name. */
export function walletLabel(wallet: PhoneWallet): string {
  if (wallet.value === null) return `${UNAVAILABLE_NOTE} Open wallet.`;
  const why = totalNote(wallet);
  const note = why ? ` ${why}` : "";
  if (!wallet.today) return `Portfolio ${wallet.value}.${note}`;
  const move = wallet.today.text.replace(/^[+−-]/, "");
  const said = wallet.today.dir === "flat"
    ? `Portfolio ${wallet.value}, flat over 24 hours`
    : `Portfolio ${wallet.value}, ${wallet.today.dir} ${move} over 24 hours`;
  return `${said}.${note}`;
}
