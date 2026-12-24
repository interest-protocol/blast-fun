# Aftermath coverage for Telegram

Checked on 14 December 2026 using public mainnet reads from the Mac. The [order reader](../../packages/server/src/modules/social/telegram/venues/orders.ts) previews SUI purchases. It has no wallet, signing or order endpoint.

| Requested venue | Router evidence | DCA | Spot limit |
| --- | --- | --- | --- |
| Blast live SUI curve | JJ returned `BlastFun` with its exact launch ID | Unverified | Unverified |
| SuiPump curve | JEAN returned `1009` for both tested inputs | Unverified | Unverified |
| Popular curve | TEST returned `1009` for both tested inputs | Unverified | Unverified |
| Any routed pool | Require a fresh response for the exact coin and amount | Unverified | Unverified |

The [official router protocol list](https://github.com/AftermathFinance/aftermath-ts-sdk/blob/main/src/packages/router/routerTypes.ts#L34-L65) includes `BlastFun`. Neither SuiPump nor Popular appears by name. A sampled failure cannot establish that all assets on a pad are unsupported. A DEX quote after migration establishes only the returned DEX route. The adapter rejects substitute or mixed pools for Blast and checks the SDK-derived launch ID against a live mainnet object within 15 seconds of the local clock.

## Reproducing the reads

[Sui GraphQL](https://graphql.mainnet.sui.io/graphql) returned these objects at checkpoint `355928855` at 16:29:32 UTC. The first type argument of each curve supplied the target coin for [Router](https://docs.aftermath.finance/for-developers/typescript-sdk/products/router).

| Object | Coin type | State observed |
| --- | --- | --- |
| [Blast JJ](https://suiscan.xyz/mainnet/object/0x13cd3a476823a88cda5143a32a0b5a15fdf2fc37c123c589d38f73e14f22250f) | `0x4d69c1257245972c26a488ccd9749b5885d4550cc881dc5bd465f56e8ab2cb8d::jj::JJ` | Live, paired with SUI |
| [SuiPump JEAN](https://suiscan.xyz/mainnet/object/0xb359931643d8dd4ffc181d620a870fbe2e61e0bd0395524370b9ca6af04e97b0) | `0x69114a18f707b0e6e19cef565eecf6786de3384e750865db677e946d54a56a41::suipump_jean::SUIPUMP_JEAN` | Ungraduated, unpaused, paired with SUIPUMP |
| [Popular TEST](https://suiscan.xyz/mainnet/object/0xce95d9b094ef27c812496380560d1832c8aca10ea0676d4bcd515a0ed6be939a) | `0x2c093d1ca800ef08c236c4908e2d103fde26f461616f81e6cd1a03a206164b57::test::TEST` | Status 0, paired with SUIPUMP |

At 16:29:42 UTC, public `POST https://aftermath.finance/api/router/trade-route` reads supplied only `coinInType`, `coinOutType` and `coinInAmount`. Inputs were 1 SUI (1,000,000,000 atoms) for each token, then 100 SUIPUMP (100,000,000 atoms of `0xaaffd090b57fcdcf293f7e7ec59c119acc910eeb5fc4aadfb4185fa56b6a2cb5::suipump::SUIPUMP`) for JEAN and TEST. JJ returned HTTP 200. The other four reads returned HTTP 500 with `Error 1009: Coin not found`.

At 16:32:08 UTC, a second JJ read through the adapter returned 448143866778561 output atoms. The 100 bps floor was 443662428110776 atoms. This was an estimate at that instant. No transaction was built or submitted.

Additional native SUI curve checks on 14 December used the same 1 SUI public router request. The unpaused, ungraduated [SuiPump curve](https://suiscan.xyz/mainnet/object/0xa1397e9cdbb4aff6f4698d1bd276bf95c961f0ddd767cf6c4dc524a9cc799d13) at checkpoint 355932270 had type argument `0x163fcff8b14eb14e749a47edd42b47b57b3a447ea926ff192ff9a4175a42afc5::suipump::SUIPUMP`. The [Popular curve](https://suiscan.xyz/mainnet/object/0xffd6a9e9912dd11c717da1f470eb2b1f4a08a2ff914cd0814724b00fae1baffd) at checkpoint 355932272 had status 0 and type argument `0x4e7eeb650e09295af60384888edaeba0a3d73319f5767c01efc724446fe982b6::puff::PUFF`. Both reads returned HTTP 500 and error 1009.

## Order boundaries

- [DCA](https://github.com/AftermathFinance/aftermath-ts-sdk/blob/main/src/packages/dca/dca.ts) accepts up to 255 trades, a per-trade amount, millisecond frequency and delay, optional price range and explicit `maxAllowableSlippageBps`. [Aftermath's REST contract](https://docs.aftermath.finance/for-developers/api/rest-api/dca-and-limit-orders) describes no per-pad eligibility guarantee for this or spot limits.
- [Spot limits](https://github.com/AftermathFinance/aftermath-ts-sdk/blob/main/src/packages/limitOrders/limitOrders.ts) use a numeric `outputToInputExchangeRate` and expiry. The [limit UI](https://docs.aftermath.finance/trade/limit-orders) requires a sell-side price feed and a USD minimum. Public `POST /api/limit-orders/min-order-size-usd` returned HTTP 200 with `5.0` during this check. Refresh it before relying on it. The optional stop closes a pending order.
- The preview requires integer slippage from 0 to 9999 bps. Use `limitFloorAtoms` with a positive ratio in output atoms per input atom. The minimum is the larger of the rounded-up ratio floor and the quoted output less the rounded-down permitted loss. A higher limit yields `meetsLimit: false`. These local constraints do not prove an Aftermath transaction enforces them.
- Keep order placement disabled until each pair, direction and lifecycle has independent eligibility, transaction inspection and simulation evidence. Verify exact amounts, fees, expiry, cancellation and authorization before any signing work. Never substitute a rounded JavaScript rate for the integer limit. The current [API authentication rules](https://docs.aftermath.finance/for-developers/api/rest-api/dca-and-limit-orders) use reusable terms signatures for sensitive actions. Keep them out of Telegram and model context.
