import { TRANSPORT_LIMITS } from "./contracts.ts";

export function privateWorkBudget(
  contract: Readonly<{ workBudgetMs?: number }>,
  maximum?: number,
): number {
  return Math.min(contract.workBudgetMs ?? TRANSPORT_LIMITS.privateDeadlineMs, maximum ?? Infinity);
}
