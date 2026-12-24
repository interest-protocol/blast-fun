import type { TelegramLink } from "../store.ts";

export type Venue = "blast" | "suipump" | "popular";
export type MarketEvent = {
  id: string;
  at: number;
  checkpoint: number;
  venue: Venue;
  launchId: string;
  symbol: string;
  kind: "created" | "open" | "bonded" | "migrated" | "buy" | "sell";
  coinType?: string;
  wallet?: string;
  creator?: string;
  mist?: string;
  price?: string;
  liquidityMist?: string;
  smart?: boolean;
};
export type Scope = { venues: Venue[]; launchId?: string; symbol?: string };
export type Condition =
  | {
      kind:
        | "created"
        | "open"
        | "bonded"
        | "migrated"
        | "creatorBuy"
        | "creatorSell"
        | "smartBuy"
        | "everyTrade"
        | "timer";
    }
  | { kind: "buy" | "sell"; minSui: string }
  | { kind: "volume"; minSui: string; minutes: number }
  | { kind: "buyers"; minSui: string; minutes: number; count: number }
  | { kind: "drop" | "rise" | "liquidityDrop" | "volumeRise"; bps: number; minutes: number }
  | { kind: "above" | "below"; price: string };
export type Action =
  | { kind: "notify" }
  | {
      kind: "paperBuy" | "paperSell";
      amount: string;
      slippageBps: number;
      count: number;
      intervalMinutes: number;
      limitPrice?: string;
    };
export type Rule = { scope: Scope; condition: Condition; action: Action };
export type SavedRule = Rule & {
  id: string;
  state: "draft" | "active" | "paused" | "complete";
  createdAt: number;
};
export type Subscription = { link: TelegramLink; rule: SavedRule };
export type SignalJob = Subscription & {
  id: string;
  leaseId?: string;
  event: MarketEvent | null;
  reason: string;
  tick: number;
  dueAt: number;
};
export interface SignalStore {
  draft(link: TelegramLink, rule: Rule): Promise<SavedRule | null>;
  approve(link: TelegramLink, id: string): Promise<SavedRule | null>;
  cancelDraft(link: TelegramLink, id: string): Promise<boolean>;
  pauseBuys(link: TelegramLink): Promise<number>;
  get(link: TelegramLink, id: string): Promise<SavedRule | null>;
  list(link: TelegramLink): Promise<SavedRule[]>;
  set(link: TelegramLink, id: string, state: "paused" | "active" | "cancelled"): Promise<boolean>;
  activeScopes?(): Promise<Scope[]>;
  subscriptions(venue: Venue, launchId: string): Promise<Subscription[]>;
  enqueue(
    subscription: Subscription,
    event: MarketEvent,
    key: string,
    reason: string,
  ): Promise<boolean>;
  claim(limit: number): Promise<SignalJob[]>;
  current(job: SignalJob): Promise<boolean>;
  defer(job: SignalJob): Promise<boolean>;
  finish(job: SignalJob, result: string, waitForMatch?: boolean): Promise<boolean>;
  history(link: TelegramLink): Promise<string[]>;
}
