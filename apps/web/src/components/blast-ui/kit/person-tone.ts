import type { PersonTone } from "./AvatarBall.tsx";

const PERSON_TONES: readonly PersonTone[] = ["buyer-pink", "buyer-green", "buyer-cyan", "buyer-violet", "buyer-gold"];

/** The one tint of a person, from their callsign, or of a wallet nobody is named for, from its whole address. "@Kai" and "kai" are one person. */
export function personTone(key: string): PersonTone {
  let hash = 7;
  for (const char of key.replace(/^@/, "").toLowerCase()) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return PERSON_TONES[(Math.imul(hash, 2654435761) >>> 0) % PERSON_TONES.length]!;
}
