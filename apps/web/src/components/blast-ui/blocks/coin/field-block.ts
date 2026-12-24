import type { ActionBlock } from "../../kit/MainAction.tsx";

/** The first field with an error, in the words of the main button. A press goes to it. */
export function fieldBlock(fields: readonly Readonly<{ key: string; action: string }>[], errors: Readonly<Record<string, string>>, inputId: (key: string) => string): ActionBlock | null {
  const wrong = fields.find(({ key }) => errors[key]);
  return wrong ? { reason: wrong.action, tone: "wrong", goTo: () => document.getElementById(inputId(wrong.key))?.focus() } : null;
}
