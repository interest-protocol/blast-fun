import { wordlists } from "ethers";

const credentials =
  /(?:seed|private[ _-]*key|privkey|mnemonic|recovery|passphrase|password|secret|api[ _-]*key|bearer|wallet-auth|sk-or-|blast_ak_|did:privy)/i;
const identifiers = /[a-z0-9_+/-]{33}|[a-f0-9]{16}|@|:|\/|[\p{C}\p{M}]/iu;
const words = new Map<string, Set<string>>();

// Reject mnemonic-shaped input even when its checksum fails, the words are
// numbered, or the user pasted a phrase in the middle of a longer message.
export function sensitive(text: string) {
  if (credentials.test(text) || identifiers.test(text)) return true;
  const tokens =
    text
      .toLowerCase()
      .normalize("NFKD")
      .match(/[\p{L}\p{M}]+/gu) ?? [];
  if (tokens.length < 12) return false;
  return Object.values(wordlists).some((list) => {
    let known = words.get(list.locale);
    if (!known) {
      known = new Set(Array.from({ length: 2048 }, (_, index) => list.getWord(index)));
      words.set(list.locale, known);
    }
    let count = 0;
    for (const word of tokens) {
      count = known.has(word) ? count + 1 : 0;
      if (count >= 12) return true;
    }
    return false;
  });
}
