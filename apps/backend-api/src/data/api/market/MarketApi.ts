import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiMiddleware from "effect/http-api/HttpApiMiddleware";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as Schema from "effect/Schema";
import {
  ActivityQuery,
  CandlePage,
  CandleQuery,
  CheckpointQuery,
  CoinParams,
  CreatorClaimsQuery,
  HoldersQuery,
  LaunchParams,
  LinksQuery,
  MarketError,
  MarketStatus,
  PadCoinsQuery,
  PadHoldersQuery,
  PadTradersQuery,
  PadHomeQuery,
  PadTradesQuery,
  PadWalletParams,
  PageQuery,
  PartnerParams,
  PoolParams,
  TradesQuery,
  WalletParams,
} from "./schemas.ts";

export class MarketDecodeErrors extends HttpApiMiddleware.Service<MarketDecodeErrors>()(
  "blast/backend-api/market/MarketDecodeErrors",
) {}

// The relay also preserves other upstream error statuses with the market error body.
const marketErrors = [400, 404, 429, 500, 502, 503, 504].map((status) =>
  HttpApiSchema.status(status)(MarketError),
);

const candleContract = {
  query: CandleQuery,
  success: CandlePage,
  error: marketErrors,
} as const;

// Preserve the provider's JSON wire data. The SDK validates each read's domain contract.
function read<
  Id extends string,
  Path extends `/${string}`,
  Query extends Schema.Top,
  Params extends Schema.Top = never,
>(id: Id, path: Path, query: Query, params?: Params) {
  return HttpApiEndpoint.get(id, path, {
    params,
    query,
    success: Schema.Json,
    error: marketErrors,
  });
}

export const MarketApi = HttpApiGroup.make("market")
  .add(
    HttpApiEndpoint.get("status", "/status", {
      query: Schema.Record(Schema.String, Schema.Never),
      success: MarketStatus,
      error: marketErrors,
    }),
    HttpApiEndpoint.get("coinCandles", "/coins/:coinType/candles", {
      ...candleContract,
      params: CoinParams,
    }),
    HttpApiEndpoint.get("poolCandles", "/pools/:venue/:poolId/candles", {
      ...candleContract,
      params: PoolParams,
    }),
    read("coin", "/coins/:coinType", CheckpointQuery, CoinParams),
    read("coinTrades", "/coins/:coinType/trades", TradesQuery, CoinParams),
    read("holders", "/coins/:coinType/holders", HoldersQuery, CoinParams),
    read("links", "/coins/:coinType/links", LinksQuery, CoinParams),
    read("distributions", "/coins/:coinType/distributions", CheckpointQuery, CoinParams),
    read("activity", "/launches/:launchId/activity", ActivityQuery, LaunchParams),
    read("pool", "/pools/:venue/:poolId", CheckpointQuery, PoolParams),
    read("trades", "/pools/:venue/:poolId/trades", TradesQuery, PoolParams),
    read("rewards", "/launches/:launchId/rewards", CheckpointQuery, LaunchParams),
    read("rewardRounds", "/launches/:launchId/reward-rounds", PageQuery, LaunchParams),
    read("walletLaunches", "/wallets/:address/launches", PageQuery, WalletParams),
    read("walletLaunchRewards", "/wallets/:address/launch-rewards", PageQuery, WalletParams),
    read("walletHolderRewards", "/wallets/:address/launch-holder-rewards", PageQuery, WalletParams),
    read("creatorClaims", "/creator-claims", CreatorClaimsQuery),
    read("partners", "/partners", PageQuery),
    read("partner", "/partners/:partnerId", CheckpointQuery, PartnerParams),
    read("partnerLaunches", "/partners/:partnerId/launches", PageQuery, PartnerParams),
    read("policy", "/launchpad/policy", CheckpointQuery),
    read("padHome", "/pads/home", PadHomeQuery),
    read("padCoins", "/pads/coins", PadCoinsQuery),
    read("padCoin", "/pads/coins/:launchId", CheckpointQuery, LaunchParams),
    read("padCandles", "/pads/coins/:launchId/candles", CandleQuery, LaunchParams),
    read("padTrades", "/pads/coins/:launchId/trades", PadTradesQuery, LaunchParams),
    read("padHolders", "/pads/coins/:launchId/holders", PadHoldersQuery, LaunchParams),
    read("padTraders", "/pads/coins/:launchId/traders", PadTradersQuery, LaunchParams),
    read("padWallet", "/pads/coins/:launchId/wallets/:address", CheckpointQuery, PadWalletParams),
  )
  .prefix("/api/launchpad/market")
  .middleware(MarketDecodeErrors);
