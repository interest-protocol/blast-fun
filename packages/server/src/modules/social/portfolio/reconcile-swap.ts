import { CETUS_CONFIRM_EVENTS } from "@blast/core/modules/defillama/frontend-fees.ts";
import { isValidTransactionDigest } from "@mysten/sui/utils";
import { z } from "zod";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { COIN_TYPE, SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import type { RoutedReceipt, RoutedTrade } from "@blast/core/modules/social/contracts/routed-trades.ts";

export const ROUTER_EVENT = CETUS_CONFIRM_EVENTS.original;
const owner = z.object({ address: z.string().regex(SUI_OBJECT_ID_PATTERN) });
const complete = z.object({ hasNextPage: z.literal(false) });
const gasUnit = z.union([z.number().int().nonnegative(), z.string().regex(/^\d{1,20}$/)]).transform(BigInt);
const amount = z.string().regex(/^[1-9]\d{0,19}$/).pipe(z.string().refine((value) => BigInt(value) < 2n ** 64n));
const coin = z.string().regex(COIN_TYPE);
const moveCoin = z.string().transform((tag) => tag.startsWith("0x") ? tag : "0x" + tag).pipe(coin);
const confirmation = z.object({
  type: z.object({ repr: z.literal(ROUTER_EVENT) }),
  json: z.object({
    from: moveCoin, target: moveCoin, amount_in: amount, amount_out: amount,
    fee_amount: z.literal("0"), fee_rate: z.literal(0),
  }),
});

const transaction = z.object({
  digest: z.string().max(44).refine(isValidTransactionDigest),
  sender: owner,
  gasInput: z.object({ gasSponsor: owner }),
  effects: z.object({
    status: z.literal("SUCCESS"),
    timestamp: z.iso.datetime(),
    checkpoint: z.object({ sequenceNumber: z.number().int().positive() }),
    gasEffects: z.object({ gasSummary: z.object({
      computationCost: gasUnit, storageCost: gasUnit, storageRebate: gasUnit,
    }) }),
    balanceChanges: z.object({
      pageInfo: complete,
      nodes: z.array(z.object({
        owner, coinType: z.object({ repr: coin }), amount: z.string().regex(/^-?[1-9]\d{0,19}$/),
      })).min(1).max(3),
    }),
    events: z.object({
      pageInfo: complete,
      nodes: z.array(z.object({
        contents: z.object({ type: z.object({ repr: z.string() }), json: z.unknown() }),
      })).max(12),
    }),
  }),
});

// Balance changes are net per owner and asset. Undo gas only on the payer's SUI
// row, including a storage rebate or a direct sale for SUI. Never infer intent.
export function reconcileSwap(raw: unknown, payer: string): RoutedTrade | null {
  const receipt = readReceipt(raw, payer);
  return receipt && !("evidence" in receipt) ? receipt : null;
}

export function readReceipt(raw: unknown, payer: string): RoutedReceipt | null {
  const tx = transaction.safeParse(raw).data;
  if (!tx || tx.sender.address !== payer || tx.gasInput.gasSponsor.address !== payer) return null;
  const { effects } = tx;
  const confirmations = effects.events.nodes.filter(({ contents }) =>
    contents.type.repr.split("<", 1)[0]!.split("::").at(-1)?.startsWith("ConfirmSwapEvent"));
  if (confirmations.length !== 1) return null;
  const swap = confirmation.safeParse(confirmations[0]!.contents).data?.json;
  if (!swap || swap.from === swap.target) return null;

  const gas = effects.gasEffects.gasSummary;
  const cost = gas.computationCost + gas.storageCost - gas.storageRebate;
  const rows = effects.balanceChanges.nodes.map(({ owner, coinType, amount }) =>
    ({ address: owner.address, type: coinType.repr, delta: BigInt(amount) }));
  const sui = rows.filter((row) => row.type === SUI_COIN_TYPE && row.address === payer);
  if (sui.length !== 1) return null;
  sui[0]!.delta += cost;
  const changes = rows.filter((row) => row.delta !== 0n);

  const debit = changes.find((row) => row.type === swap.from && row.address === payer);
  const credit = changes.find((row) => row.type === swap.target);
  if (!debit) return null;
  const amount = BigInt(swap.amount_in);
  const base = {
    digest: tx.digest, timestamp: effects.timestamp, checkpoint: effects.checkpoint.sequenceNumber,
    payer, net_gas_mist: String(cost),
    input: { coin_type: swap.from, atoms: swap.amount_in },
    output: { coin_type: swap.target, atoms: swap.amount_out },
  };

  // The event records a router output, never a destination. Require an exact
  // gas-adjusted debit even when the asset has no net balance credit.
  if (changes.length === 1 && debit.delta === -amount && swap.from === SUI_COIN_TYPE) {
    return { ...base, evidence: "output_unconfirmed", recipient: null };
  }
  if (credit?.delta !== BigInt(swap.amount_out)) return null;
  if (changes.length === 2 && debit.delta === -amount) return { ...base, recipient: credit.address };

  // A separate credit may be in SUI or a third asset.
  // Never label it as a fee or infer the purpose of the transfer.
  const extra = changes.find(row => row !== debit && row !== credit);
  if (changes.length !== 3 || swap.from !== SUI_COIN_TYPE || !extra || extra.type === swap.target ||
      extra.address === payer || extra.delta <= 0n ||
      (debit.delta !== -amount && (extra.type !== swap.from || debit.delta !== -amount - extra.delta))) return null;
  return {
    ...base, evidence: "extra_credit", recipient: credit.address, paid_atoms: String(-debit.delta),
    extra_recipient: extra.address, extra_credit: { coin_type: extra.type, atoms: String(extra.delta) },
  };
}
