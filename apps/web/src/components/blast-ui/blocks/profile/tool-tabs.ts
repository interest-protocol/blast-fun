/** The tabs of the profile's own pages and what each list's two columns hold: one place for the pages and for the frames that load before them. */
export const HISTORY_TABS = ["visited", "likes", "transactions"] as const;
export type HistoryTab = (typeof HISTORY_TABS)[number];
export const HISTORY_TAB_NAMES = { visited: "Visited", likes: "Likes", transactions: "Transactions" } as const;
/** The lists behind the tabs: Visited holds two, one switch apart. */
export type HistoryList = "coins" | "wallets" | "likes" | "transactions";
export const HISTORY_NAMES = { coins: "Coins", wallets: "Wallets", likes: "Likes", transactions: "Transactions" } as const;
export const VISITED = [{ value: "coins", label: "Coins" }, { value: "wallets", label: "Wallets" }] as const;
export const historyTabOf = (list: HistoryList): HistoryTab => list === "coins" || list === "wallets" ? "visited" : list;
export const HISTORY_COLUMNS = {
  coins: ["Coin", "Market cap · Since visit"], wallets: ["Wallet or profile", "Visited"],
  likes: ["Post", "Coin · Liked"], transactions: ["Coin", "Value · Amount"],
} as const;

export const PRESALE_TABS = ["backed", "created", "record", "saved"] as const;
export type PresaleTab = (typeof PRESALE_TABS)[number];
export const PRESALE_NAMES = { backed: "Backed", created: "Created", record: "Record", saved: "Following" } as const;
export const PRESALE_COLUMNS = {
  backed: ["Coin", "Value · Status"], created: ["Coin", "Filled · Status"],
  record: ["Coin", "Result · Paid"], saved: ["Coin", "Price · Status"],
} as const;

export const VESTING_TABS = ["receiving", "created", "history"] as const;
export type VestingTab = (typeof VESTING_TABS)[number];
export const VESTING_NAMES = { receiving: "Receiving", created: "Created", history: "History" } as const;
export const VESTING_COLUMNS = {
  receiving: ["Coin", "To claim · Total"], created: ["Coin", "Locked · Total"], history: ["Coin", "Amount · Paid"],
} as const;
/** Each vesting list's own name, also what its search is over. */
export const VESTING_LABELS = { receiving: "Vestings", created: "Vestings", history: "Vesting history" } as const;

export const INVITE_TABS = ["people", "payments"] as const;
export type InviteTab = (typeof INVITE_TABS)[number];
export const INVITE_NAMES = { people: "People", payments: "Payments" } as const;
export const INVITE_COLUMNS = { people: ["Person", "Joined"], payments: ["Coin", "Paid"] } as const;
export const INVITE_LABELS = { people: "People you invited", payments: "Referral payments" } as const;
