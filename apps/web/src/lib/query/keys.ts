import { partialMatchKey, type QueryKey } from "@tanstack/react-query";

/** Public reads share one cache; private reads are removed when the viewer changes. */
const ROOT = "blast";

/** A list of ids as a key part: sorted and de-duplicated, so order never splits the cache. */
export function sortedIds(ids: readonly string[]): readonly string[] {
  return [...new Set(ids)].sort();
}

export const queryKeys = {
  all: [ROOT] as const,

  /* ---- Public reads (no credentials; CDN s-maxage=10) ---- */
  public: [ROOT, "public"] as const,

  suiName: (address: string | null) => [ROOT, "public", "sui-name", address] as const,

  competitions: {
    swap: () => [ROOT, "public", "competitions", "swap"] as const,
    board: (slug: string | null, page: number, period: string) => [ROOT, "public", "competitions", slug, page, period] as const,
  },
  /** The account ranking, by search and page. */
  leaderboard: (search: string, page: number) => [ROOT, "public", "leaderboard", search, page] as const,
  leaderboardFigure: (place: number) => [ROOT, "public", "leaderboard-figure", place] as const,
  workspace: {
    activity: (window: string, rows: number, cursor: string | null) => [ROOT, "public", "workspace-activity", window, rows, cursor] as const,
    feed: (rows: number, cursor: string | null) => [ROOT, "public", "workspace-feed", rows, cursor] as const,
    feedAssets: (ids: string) => [ROOT, "public", "workspace-feed-assets", ids] as const,
    presales: (window: string) => [ROOT, "public", "workspace-presales", window] as const,
    portfolioCapabilities: [ROOT, "public", "workspace-portfolio-capability"] as const,
    portfolioCapability: (coinType: string | null) => [ROOT, "public", "workspace-portfolio-capability", coinType] as const,
    portfolioPresales: (ids: readonly string[]) => [ROOT, "public", "workspace-portfolio-presales", ids] as const,
    assetSearch: (term: string, cursor: string | null) => [ROOT, "public", "workspace-asset-search", term, cursor] as const,
    traders: (search: string, page: number, rows: number) => [ROOT, "public", "workspace-traders", search, page, rows] as const,
    traderAssets: (trader: string, ids: string) => [ROOT, "public", "workspace-trader-assets", trader, ids] as const,
    coins: (source: QueryKey) => [...source, "workspace-coins"] as const,
    /** Every page of Discover's Bonding list (`BondingCurves`): rows carry each curve's launch id. */
    bonding: [ROOT, "public", "workspace-bonding"] as const,
    /** `GET /api/launchpad/market/coins/<coin type>`: the coin summary, or null when the coin is no Blast launch. */
    coinSummary: (network: string, coinType: string) => [ROOT, "public", "workspace-coin-summary", network, coinType] as const,
    /** `GET /api/launchpad/market/coins/<coin type>`: from the coin summary, the launch whose curve is the coin's current pool, or null. */
    curveLaunch: (network: string, coinType: string) => [ROOT, "public", "workspace-curve-launch", network, coinType] as const,
    curvePool: (launchId: string) => [ROOT, "public", "workspace-curve-pool", launchId] as const,
  },

  /** `GET /api/social/happening`: the live tape, Today on Blast, the right column. */
  happening: () => [ROOT, "public", "happening"] as const,

  /** `GET /api/social/activity…`: the Blast-mode ticker's rows, by its query string. */
  activity: {
    all: [ROOT, "public", "activity"] as const,
    list: (query: string) => [ROOT, "public", "activity", query] as const,
  },

  /** `GET /api/social/trades/coins?q=<coin type>`: one coin outside any sale, by its exact type. */
  tradeCoin: (coinType: string) => [ROOT, "public", "trade-coin", coinType] as const,

  /** `GET /api/social/trades/coins?q=&cursor=`: one page of the coin picker's catalog. */
  tradeCoins: (q: string | null, cursor: string | null) => [ROOT, "public", "trade-coins", q, cursor] as const,

  /** `/api/social/presales…`: the presales list (by its query string) and one sale's public read. */
  presales: {
    all: [ROOT, "public", "presales"] as const,
    lists: [ROOT, "public", "presales", "list"] as const,
    details: [ROOT, "public", "presales", "detail"] as const,
    list: (query: string) => [ROOT, "public", "presales", "list", query] as const,
    detail: (presaleId: string) => [ROOT, "public", "presales", "detail", presaleId] as const,
  },

  /** Public profiles: the page, its tabs, the opted-in public portfolio. */
  profiles: {
    saleStory: (position: string) => [ROOT, "public", "sale-story", position] as const,
    all: [ROOT, "public", "profiles"] as const,
    detail: (callsign: string) => [ROOT, "public", "profiles", callsign] as const,
    read: (callsign: string, path: string) => [ROOT, "public", "profiles", callsign, "read", path] as const,
  },

  /** Wallet pages (`/wallet/{address}`): the page's read and its sales, by address. */
  wallets: {
    read: (address: string, path: "page" | "sales" | "trades" | "routed-trades" | "launches" | "1w" | "1m") => [ROOT, "public", "wallets", address, path] as const,
  },

  /** `GET /api/social/search?q=`: by the normalised term. */
  search: (term: string) => [ROOT, "public", "search", term] as const,

  /**
   * `GET /api/social/prices` (R3-20): one sale's or coin's history over a
   * window (`presale:<id>` / `coin:<type>`), batched into one request per tick
   * by the price client; and a whole set read at once (Blast mode's trading
   * cards), by the ids as asked.
   */
  prices: {
    all: [ROOT, "public", "prices"] as const,
    history: (subject: string, window: string, points?: number) =>
      (points === undefined
        ? [ROOT, "public", "prices", "history", subject, window]
        : [ROOT, "public", "prices", "history", subject, window, points]) as readonly (string | number)[],
    /** One coin's opening prices, for the period tiles under its chart. */
    opens: (coin: string) => [ROOT, "public", "prices", "opens", coin] as const,
    batches: [ROOT, "public", "prices", "batch"] as const,
    batch: (window: string, ids: string) => [ROOT, "public", "prices", "batch", window, ids] as const,
  },

  /**
   * The coin-centred Home's public reads (`/api/social/home…`): Discover's
   * pages by their query string, the Watchlist's items by sorted sale ids and
   * window, one coin's thread by sale and window, one coin's discussion.
   */
  /** The app Home's three columns for one window (`/api/app/home`). */
  appHomeLists: [ROOT, "public", "app-home"] as const,
  appHome: (window: string) => [ROOT, "public", "app-home", window] as const,
  home: {
    all: [ROOT, "public", "home"] as const,
    /** `GET /api/launchpad/theses`: the theses written on a launch before its coin had the one box. */
    launchTheses: (launchId: string) => [ROOT, "public", "home", "launch-theses", launchId] as const,
    /** `GET /api/social/home/theses?feed=`: the theses over every coin, on one, or by one author. */
    theses: (order: "top" | "new", about?: Readonly<{ coin: string } | { author: string }>) => [ROOT, "public", "home", "theses", order, ...(about ? [about] : [])] as const,
    discoveries: [ROOT, "public", "home", "discover"] as const,
    listedRefresh: (saleId: string) => [ROOT, "public", "home", "listed-refresh", saleId] as const,
    coinLists: [ROOT, "public", "home", "coins"] as const,
    discover: (query: string) => [ROOT, "public", "home", "discover", query] as const,
    coins: (window: string, ids: readonly string[], holderLimit?: number) => [ROOT, "public", "home", "coins", window, sortedIds(ids), ...(holderLimit === undefined ? [] : [holderLimit])] as const,
    threads: [ROOT, "public", "home", "thread"] as const,
    /** `minUsd`: the read leaves trades proven under it out (the small-trade filter); null keeps every trade. */
    presaleTrades: (presaleId: string, minUsd: number | null) => [ROOT, "public", "home", "presale-trades", presaleId, minUsd] as const,
    thread: (presaleId: string, window: string) => [ROOT, "public", "home", "thread", presaleId, window] as const,
    discussion: (presaleId: string) => [ROOT, "public", "home", "discussion", presaleId] as const,
    traders: (window: string) => [ROOT, "public", "home", "traders", window] as const,
    /** `GET /api/social/home/activity-stream`: the day's newest trades across every coin. */
    liveTrades: [ROOT, "public", "home", "live-trades"] as const,
  },

  /**
   * The keyset feeds (FeedList, `useInfiniteQuery`), by endpoint. Owned by
   * the feed migration; listed here so a hint can name them.
   */
  feed: {
    all: [ROOT, "public", "feed"] as const,
    list: (endpoint: string) => [ROOT, "public", "feed", "list", endpoint] as const,
  },

  /**
   * Quotes (the swap and commit quote engines). Owned by the quote migration;
   * never invalidated by a hint (a quote is refreshed by its own expiry).
   */
  quotes: {
    all: [ROOT, "quotes"] as const,
    swap: (params: Readonly<Record<string, string | number | boolean | null>>) => [ROOT, "quotes", "swap", params] as const,
    commit: (params: Readonly<Record<string, string | number | boolean | null>>) => [ROOT, "quotes", "commit", params] as const,
  },

  /* ---- The viewer's own reads (private, no-store) ---- */
  me: {
    history: (owner: string) => [ROOT, "me", "history", owner] as const,
    promotions: (viewer: string | null, session?: string) => [ROOT, "me", "promotions", viewer, session] as const,
    promotion: (id: string | undefined) => [ROOT, "me", "promotion", id] as const,
    competitionRank: (slug: string, viewer: string | null) => [ROOT, "me", "competitions", "rank", slug, viewer] as const,
    invitees: (callsign: string) => [ROOT, "me", "invitees", callsign] as const,
    referralLink: (callsign: string) => [ROOT, "me", "referrals", callsign, "link"] as const,
    referralMonths: (callsign: string) => [ROOT, "me", "referrals", callsign, "months"] as const,
    all: [ROOT, "me"] as const,
    /** `GET /api/social/me/following/wallets`: the followed wallets a tab filters buy hints by, per account. */
    followingWallets: (accountId?: string) => (accountId === undefined ? ([ROOT, "me", "following-wallets"] as const) : ([ROOT, "me", "following-wallets", accountId] as const)),
    connections: {
      all: [ROOT, "me", "connections"] as const,
      counts: (callsign: string, scope: string) => [ROOT, "me", "connections", scope, callsign, "counts"] as const,
      list: (callsign: string, scope: string, tab: string, q: string) => [ROOT, "me", "connections", scope, callsign, tab, q] as const,
    },
    /** `GET /api/social/me`: the account, per signed-in identity (a Privy user id, or "wallet"). */
    linkedSession: (owner: string | undefined, user: string | undefined, selection: string | null) =>
      [ROOT, "me", "linked-session", owner, user, selection] as const,
    account: (identity?: string) => (identity === undefined ? ([ROOT, "me", "account"] as const) : ([ROOT, "me", "account", identity] as const)),
    /**
     * `POST /api/social/viewer-state`: the viewer-state store's per-id answers
     * (follows, reactions, followed backers, "follows you"), under the viewer's
     * scope (callsign): `[…, scope, kind, id]`. The store batches the reads.
     */
    marketBuyers: (scope: string, ids: readonly string[]) => [ROOT, "me", "market-buyers", scope, sortedIds(ids)] as const,
    viewerState: (scope: string) => [ROOT, "me", "viewer-state", scope] as const,
    /** `POST /api/social/presales/viewer`: the viewer's position in each sale, by sorted presale ids. */
    presaleViewer: (presaleIds: readonly string[]) => [ROOT, "me", "presale-viewer", sortedIds(presaleIds)] as const,
    presaleViewerAll: [ROOT, "me", "presale-viewer"] as const,
    /** Buys that went in and that no server read counts yet (`landed-buys.ts`); nothing fetches it. */
    landedBuys: [ROOT, "me", "landed-buys"] as const,
    /** `GET /api/presale/presales/{id}/proof?wallet=`: the wallet's allowlist leaf for one sale. */
    allowlistLeaf: (presaleId: string, wallet: string) => [ROOT, "me", "allowlist-leaf", presaleId, wallet] as const,
    /**
     * `POST /api/social/me/home/following`: the viewer's Following source by
     * window, the followed participation of sales on screen, and one sale's
     * followed-only thread, under the viewer's scope (callsign).
     */
    home: {
      all: [ROOT, "me", "home"] as const,
      /** `GET /api/social/home/traders/week`: what the traders share with this viewer. */
      weekTraders: (scope: string) => [ROOT, "me", "home", scope, "week-traders"] as const,
      following: (scope: string, window: string, page: number, limit: number) => [ROOT, "me", "home", scope, "following", window, page, limit] as const,
      /** The same source read page after page into one list (the app Home's Following filter on Trending). */
      followingPages: (scope: string, window: string, limit: number) => [ROOT, "me", "home", scope, "following-pages", window, limit] as const,
      preview: (scope: string, window: string, ids: readonly string[]) => [ROOT, "me", "home", scope, "preview", window, sortedIds(ids)] as const,
      thread: (scope: string, presaleId: string, window: string) => [ROOT, "me", "home", scope, "thread", presaleId, window] as const,
      tape: (scope: string, window: string) => [ROOT, "me", "home", scope, "tape", window] as const,
    },
    /** `GET /api/social/me/settings`. */
    settings: (accountId?: string, principal?: string) => [ROOT, "me", "settings", ...(accountId ? [accountId] : []), ...(principal !== undefined ? [principal] : [])] as const,
    /** `GET /api/social/me/wallet`: balances (USDC, SUI, sale coins). */
    walletListing: (params: Readonly<Record<string, string | number | boolean>>) => [ROOT, "me", "wallet", params] as const,
    wallet: () => [ROOT, "me", "wallet"] as const,
    walletBalances: [ROOT, "me", "wallet", "balance"] as const,
    /** One coin's balance in one wallet on one network; under `wallet()`, so every balance invalidation reaches it. */
    walletBalance: (network: string, address: string, coinType?: string) => [ROOT, "me", "wallet", "balance", network, address, ...(coinType === undefined ? [] : [coinType])] as const,
    creatorNoticeRoot: () => [ROOT, "me", "claims", "creator-notices"] as const,
    creatorNotices: (accountId: string | null, wallet: string | null | undefined, source: "wallet" | "account" | "inbox" | "peek") =>
      [ROOT, "me", "claims", "creator-notices", accountId, wallet, source] as const,
    creatorCaps: (viewer: string, launchId: string) => [ROOT, "me", "creator-caps", viewer, launchId] as const,
    creatorLinks: (viewer: string, launchId: string) => [ROOT, "me", "creator-links", viewer, launchId] as const,
    walletPreview: (user: string, session: string, address: string) => [ROOT, "me", "wallet-preview", user, session, address] as const,
    walletIdentity: (viewer: string) => [ROOT, "me", "wallet", "identity", viewer] as const,
    /** `GET /api/social/me/portfolio`: the gold card, positions, P&L. */
    portfolio: () => [ROOT, "me", "portfolio"] as const,
    /** Sell all: how a held coin trades, and what all of it sells for now. */
    sellAllPlan: (coinType: string) => [ROOT, "me", "sell-all", "plan", coinType] as const,
    sellAllPrices: () => [ROOT, "me", "sell-all", "price"] as const,
    /** `rated`: the coin and the payout coin had dollars to judge the price by; dust needs none. */
    sellAllPrice: (shownOn: "button" | "list", payout: string, rated: boolean | "dust", slippageBps: number, coinType: string, atoms: string) => [ROOT, "me", "sell-all", "price", shownOn, payout, rated, slippageBps, coinType, atoms] as const,
    sellAllServerPrices: (opening: number, coinType: string) => [ROOT, "me", "sell-all", "server-price", opening, coinType] as const,
    sellAllServerPrice: (opening: number, coinType: string, payout: string, rated: boolean | "dust", slippageBps: number, atoms: string) => [ROOT, "me", "sell-all", "server-price", opening, coinType, payout, rated, slippageBps, atoms] as const,
    /** PnL since launch shares the portfolio prefix so completed transactions invalidate it. */
    portfolioRead: (workspaceScope?: string, summary = true) => [ROOT, "me", "portfolio", ...(workspaceScope ? ["workspace", workspaceScope] : []), ...(summary ? [] : ["holdings"])] as const,
    accountHistory: (scope: string) => [ROOT, "me", "portfolio", "activity", scope] as const,
    portfolioHistory: (range: string) => [ROOT, "me", "portfolio", "history", range] as const,
    periodPnl: (scope: string, period: string) => [ROOT, "me", "portfolio", "pnl", "range", scope, period] as const,
    portfolioPnl: (scope: string) => [ROOT, "me", "portfolio", "pnl", "account-card", scope] as const,
    pnl: (wallet?: string) => wallet === undefined
      ? [ROOT, "me", "portfolio", "pnl"] as const
      : [ROOT, "me", "portfolio", "pnl", wallet] as const,
    /**
     * `GET /api/social/me/home/trades?coin=`: the account's own trades of one coin before this visit, for the chart's
     * marks. Not under `portfolio()`: the chart keeps the trades made while the page is open (`keptChartTrades`), so a
     * trade or a refresh need not read these again. Linking or unlinking a wallet changes the answer, so `wallets` is in both.
     */
    ownChartTrades: (scope: string, wallets: string, coinType: string) => [ROOT, "me", "chart-trades", scope, wallets, coinType] as const,
    keptChartTrades: (scope: string, wallets: string, coinType: string) => [ROOT, "me", "kept-chart-trades", scope, wallets, coinType] as const,
    /**
     * `GET /api/social/me/portfolio/position?coin=`: the coin page's position, under the portfolio prefix a completed trade
     * invalidates. Keyed by the active wallet, which belongs to one account, so another account never reads this answer.
     */
    portfolioPosition: (wallet: string, coinType: string) => [ROOT, "me", "portfolio", "position", wallet, coinType] as const,
    /** `GET /api/social/me/home/theses/eligibility?coin=`: the position a thesis would carry, so a completed trade reads it again. */
    thesisEligibility: (scope: string, coinType: string) => [ROOT, "me", "portfolio", "thesis-eligibility", scope, coinType] as const,
    /** `GET /api/social/me/home/theses`: the theses of the people the account follows. */
    thesesFollowing: { all: [ROOT, "me", "theses-following"] as const, list: (scope: string, coin?: string) => [ROOT, "me", "theses-following", scope, ...(coin ? [coin] : [])] as const },
    /** `GET /api/social/home/theses/holdings`: what the authors of these theses share with this viewer, amounts and all with `bags`; `scope` is empty when signed out. */
    thesisHoldings: (scope: string, bags: boolean, thesisIds: readonly string[]) => [ROOT, "me", "thesis-holdings", scope, bags, thesisIds] as const,
    /** `GET /api/social/me/home/theses/eligibility`: when the account may post its next thesis. A post writes it, so it is read once a visit. */
    thesisTurn: (scope: string) => [ROOT, "me", "thesis-turn", scope] as const,
    /** The account's own thesis on its way out, a mutation: every box of the coin waits for it, not only the one it was sent from. */
    thesisPost: (scope: string, coin: string) => [ROOT, "me", "thesis-post", scope, coin] as const,
    /** What the account posted and deleted on this visit, written here and never fetched: laid over the lists, which can be older. */
    ownTheses: (scope: string) => [ROOT, "me", "own-theses", scope] as const,
    portfolioCoins: (page: number, search: string, hideSmall = false) => [ROOT, "me", "portfolio", "coins", page, search, hideSmall] as const,
    creatorEarnings: () => [ROOT, "me", "creator-earnings"] as const,
    /** `GET /api/social/me/creator-commitment` (LP-16): the account's creator commitment; it never changes. */
    creatorCommitment: () => [ROOT, "me", "creator-commitment"] as const,
    /** `GET /api/social/me/rewards` (OA-45): the summary with the latest payouts, and each coin's payout pages. */
    rewards: {
      all: [ROOT, "me", "rewards"] as const,
      summary: (callsign: string) => [ROOT, "me", "rewards", "summary", callsign] as const,
      coin: (presaleId: string) => [ROOT, "me", "rewards", "coin", presaleId] as const,
    },
    /** `GET /api/social/me/presales`: the sales the viewer is in. */
    presales: (positionsOnly = false, wallet?: string) => wallet ? ([ROOT, "me", "presales", "positions", "wallet", wallet] as const) : positionsOnly ? ([ROOT, "me", "presales", "positions"] as const) : ([ROOT, "me", "presales"] as const),
    createdPresales: () => [ROOT, "me", "presales", "created"] as const,
    /** `GET /api/social/me/transactions?limit=`. */
    transactions: {
      all: [ROOT, "me", "transactions"] as const,
      list: (limit: number) => [ROOT, "me", "transactions", limit] as const,
    },
    /** Notifications: the unread count and the pages. */
    notifications: {
      all: [ROOT, "me", "notifications"] as const,
      unread: () => [ROOT, "me", "notifications", "unread"] as const,
      arrivals: () => [ROOT, "me", "notifications", "arrivals"] as const,
      signals: (accountId: string) => [ROOT, "me", "notifications", "signals", accountId] as const,
      /** What a visit read past them, for one group (null: of every one). */
      olderSignals: (accountId: string, group: string | null = null) => [ROOT, "me", "notifications", "older-signals", accountId, ...group === null ? [] : [group]] as const,
    },
    /** The watchlist: the saved keys and the saved sales' page. */
    watchlist: {
      all: [ROOT, "me", "watchlist"] as const,
      pages: [ROOT, "me", "watchlist", "page"] as const,
      keys: () => [ROOT, "me", "watchlist", "keys"] as const,
      page: (query: string) => [ROOT, "me", "watchlist", "page", query] as const,
    },
    /** `GET /api/social/me/profile`: the profile editor's read. */
    profileEdit: () => [ROOT, "me", "profile-edit"] as const,
    /** `GET /api/social/profiles/:callsign/mutuals` (signed-in). */
    mutuals: (callsign: string) => [ROOT, "me", "mutuals", callsign] as const,
    /** Claims the viewer can make (Blast mode's dock). */
    claims: () => [ROOT, "me", "claims"] as const,
    /** A sale's read with the viewer's credentials (the commit sheet's). */
    commitSale: (presaleId: string) => [ROOT, "me", "commit-sale", presaleId] as const,
    /** `GET /api/social/sales/:id/metadata` (R3-28): the sale's metadata and whether this viewer may edit it. */
    saleMetadata: (presaleId: string) => [ROOT, "me", "sale-metadata", presaleId] as const,
  },
} as const;

/** Query predicates live beside the key shapes they inspect. */
export function isCommitQuoteFor(queryKey: QueryKey, viewer: string | null): boolean {
  return partialMatchKey(queryKey, queryKeys.quotes.commit({ viewer }));
}

export function isPortfolioCoinsFilter(queryKey: QueryKey, search: string, hideSmall: boolean): boolean {
  const [, , , kind, , keySearch, keyHideSmall] = queryKey;
  return partialMatchKey(queryKey, queryKeys.me.portfolio()) && kind === "coins" && keySearch === search && keyHideSmall === hideSmall;
}
