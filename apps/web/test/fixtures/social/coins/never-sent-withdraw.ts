import { registerHooks } from "node:module";

import type { WithdrawDependencies, WithdrawRequest, WithdrawResult } from "#web/components/social/coins/withdraw-flow.ts";

const DIGEST = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
const presses: Readonly<{ requestId: string; knownDigest?: string | null }>[] = [];
/** What the next sends answer, in order. */
const answers: (() => WithdrawResult | Promise<WithdrawResult>)[] = [];
/** What ends each press while nothing went out. */
const signals: AbortSignal[] = [];
/** While on, a send hangs before it has a digest, as on a slow network or in the wallet. */
const early = { on: false };
/** The digest the next send gets. */
const sent = { digest: DIGEST };
/** Gives the newest send that hung before it had a digest its digest now. */
const publish: { last: (() => void) | null } = { last: null };
/** Takes the newest send's digest away again, as a refusal does before its answer. */
const refuse: { last: (() => void) | null } = { last: null };

/** Import before a screen that withdraws: its send gets a digest, then turns out never to have left, unless `answers` says otherwise. `presses` is what each press asked for. */
Object.assign(globalThis, {
  neverSentWithdraw: async (deps: WithdrawDependencies, { requestId }: WithdrawRequest): Promise<WithdrawResult> => {
    signals.push(deps.press!);
    presses.push({ requestId, knownDigest: deps.knownDigest });
    publish.last = () => deps.onDigest?.(sent.digest, { id: "reservation", sendByMs: 1 });
    if (!deps.knownDigest && !early.on) {
      deps.onDigest?.(sent.digest, { id: "reservation", sendByMs: 1 });
      refuse.last = () => deps.onDigest?.(null);
    }
    return answers.shift()?.() ?? { status: "failed", message: "Not sent", digest: null, neverSent: true };
  },
});
const url = `data:text/javascript,${encodeURIComponent("export const runWithdraw = (...input) => globalThis.neverSentWithdraw(...input);")}`;
registerHooks({ resolve: (specifier, context, next) => /\/withdraw-flow(\.ts)?$/.test(specifier) ? { shortCircuit: true, url } : next(specifier, context) });

export { answers, DIGEST, early, presses, publish, refuse, sent, signals };
