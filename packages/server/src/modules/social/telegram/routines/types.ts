import type { TelegramLink } from "../store.ts";

export type Coin = Readonly<{ launchId: string; symbol: string }>;

export type RoutineInput = Coin &
  (
    | Readonly<{ kind: "dca"; amount: string; intervalMinutes: number }>
    | Readonly<{ kind: "price"; direction: "above" | "below"; price: string }>
  );

export type Routine = RoutineInput & Readonly<{ id: string; nextAtMs: number }>;
export type RoutineClaim = Readonly<{ link: TelegramLink; routine: Routine }>;

export interface RoutineStore {
  watch(link: TelegramLink, coin: Coin): Promise<boolean>;
  unwatch(link: TelegramLink, launchId: string): Promise<boolean>;
  watchlist(link: TelegramLink): Promise<Coin[]>;
  draft(link: TelegramLink, input: RoutineInput): Promise<Routine | null>;
  approve(link: TelegramLink, id: string): Promise<Routine | null>;
  list(link: TelegramLink): Promise<Routine[]>;
  current(link: TelegramLink, id: string): Promise<boolean>;
  cancel(link: TelegramLink, id: string): Promise<boolean>;
  claim(limit?: number): Promise<RoutineClaim[]>;
}
