import { type createMatcher, evaluatePaperPrice } from "./matcher.ts";
import type { MarketEvent, Subscription, SavedRule } from "./types.ts";

type Evaluate = ReturnType<ReturnType<typeof createMatcher>["observe"]>;
type Hit = { subscription: Subscription; event: MarketEvent; key: string; reason: string };
type Pending = { orders: Map<string, Hit>; alerts: Hit[] };
export type Fanout = Map<string, Pending>;

function eligible(
  { state, scope, createdAt, condition, action }: SavedRule,
  event: MarketEvent,
  complete: boolean,
  gap: boolean,
) {
  if (state !== "active" || createdAt > event.at || !scope.venues.includes(event.venue))
    return false;
  if (scope.launchId && scope.launchId !== event.launchId) return false;
  if (scope.symbol && scope.symbol !== event.symbol) return false;
  if ((gap || !complete) && action.kind !== "notify") return false;
  return complete || !("minutes" in condition || "price" in condition);
}

export function matchEvent(
  out: Fanout,
  event: MarketEvent,
  subscriptions: Subscription[],
  evaluate: Evaluate,
  complete: boolean,
  gap: boolean,
) {
  const matches = new Map<string, ReturnType<Evaluate>>();
  for (const subscription of subscriptions) {
    const { rule } = subscription;
    if (!eligible(rule, event, complete, gap)) continue;
    const level = rule.action.kind !== "notify" && "price" in rule.condition;
    const key = (level ? "level" : "cross") + JSON.stringify(rule.condition);
    if (!matches.has(key))
      matches.set(
        key,
        level ? evaluatePaperPrice(event, rule.condition) : evaluate(rule.condition),
      );
    const match = matches.get(key);
    if (!match) continue;
    accumulate(out, { event, subscription, ...match });
  }
}

function accumulate(out: Fanout, hit: Hit) {
  const { link, rule } = hit.subscription;
  const pending: Pending = out.get(link.grantId) ?? { orders: new Map(), alerts: [] };

  if (rule.action.kind === "notify") {
    if (pending.alerts.length < 50) pending.alerts.push(hit);
  } else if (!pending.orders.has(rule.id)) pending.orders.set(rule.id, hit);
  out.set(link.grantId, pending);
}
