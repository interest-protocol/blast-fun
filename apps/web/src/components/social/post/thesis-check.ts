import { validateWhy, type WhyTextRefusal } from "@blast/core/modules/social/whys/validate.ts";

/** The words as they can be posted, or why they can't. Nothing typed yet is neither. */
export function checkThesis(text: string): Readonly<{ text: string | null; problem: WhyTextRefusal | null }> {
  if (text.trim() === "") return { text: null, problem: null };
  const checked = validateWhy(text);
  return checked.ok ? { text: checked.text, problem: null } : { text: null, problem: checked.code };
}

/** Why words can't be posted, on Post itself; short enough that Post never changes size. */
const STOPPED: Readonly<Record<WhyTextRefusal, string>> = { why_has_link: "No links", why_too_long: "Too long", why_invalid: "One line", why_empty: "Post" };

export function postLabel(problem: WhyTextRefusal | null): string {
  return problem ? STOPPED[problem] : "Post";
}
