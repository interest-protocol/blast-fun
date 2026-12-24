import type { AnswerPart } from "@blast/core/modules/assistant/contract.ts";

/** Words come one by one; a card takes as long as a few of them. */
const CARD_STEPS = 4;

export const WRITE_EVERY_MS = 40;

const words = (text: string): readonly string[] => text.split(/(?<=\s)(?=\S)/);

function steps(part: AnswerPart): number {
  return "text" in part ? words(part.text).length : CARD_STEPS;
}

export function stepsOf(parts: readonly AnswerPart[]): number {
  return parts.reduce((sum, part) => sum + steps(part), 0);
}

/** One step at a time, and faster the further it is behind what the agent already wrote. */
export function nextStep(step: number, total: number): number {
  return Math.min(total, step + Math.max(1, Math.ceil((total - step) / 12)));
}

/** The answer as far as it is written after so many steps. A card shows whole or not at all. */
export function writtenSoFar(parts: readonly AnswerPart[], step: number): readonly AnswerPart[] {
  const written: AnswerPart[] = [];
  let left = step;
  for (const part of parts) {
    const cost = steps(part);
    if (left >= cost) written.push(part);
    else if (left > 0 && "text" in part) written.push({ ...part, text: words(part.text).slice(0, left).join("") });
    left -= cost;
    if (left <= 0) break;
  }
  return written;
}
