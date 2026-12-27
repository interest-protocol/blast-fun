# Prices

The admin website sets what Blast charges for a coin name, a boost, a presale, a coin
launch and a post-quantum coin.

Jose's rulings:

- Everything is paid in SUI, so that the treasury holds SUI.
- A presale has a fee so that few people make one. The contract has no such fee; only our
  page asks for it.
- Nobody is charged a price they did not see. When a price moves, the buyer is shown the new
  one before they sign, and an order keeps the price it was made at.

A price does not open or close a sale. The treasury, pause and read settings of
`blast-backend-api` do that. Coin names are the exception: they also wait for their first
SUI price. While `BLAST_PRESALE_FEE_TREASURY` is unset, a presale that should pay the fee
cannot be published.

**Before you roll back migration `0229_admin_controls`:** it deletes every price, every
banned coin name and every quantum mark set on the admin website. Pause sales and copy
`mission_control_sale_price`, `mission_control_banned_coin_name` and
`social_coin_quantum_proof` first.
