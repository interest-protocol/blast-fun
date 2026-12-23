# Prices

The admin website sets what three things cost (Jose, 2026-12-22): a
[coin name](../social/coin-names.md) in whole USDC, and a
[boost](../social/promoted-coins.md) and [creating a presale](../social/presale-fee.md)
in whole SUI, each from 1 to 100,000 and with a reason.

- The next buyer pays the new price at once. Pages show it within about a minute
  (10 seconds in the backend's shared cache plus the edge's share window). A buyer
  whose screen still shows the old price is told that it changed before they sign.
  A purchase already being made when the price changes keeps the price it began with.
- An order keeps the price it was made at. Its `price_version` is `admin-<n>`,
  the nth price set here, or the date of the price list in the code.
- A price never opens or closes a sale. That stays with the service's settings
  (the treasury, the pause and the read switches), and so does who may buy during
  a test.
- Until a price is set here, the service's own setting applies
  (`BLAST_COIN_NAME_PRICE_USDC`, `BLAST_PROMOTION_PRICE_SUI`). A presale costs
  10 SUI, and it is on sale once `BLAST_PRESALE_FEE_TREASURY` is set.

`/api/admin/prices` uses the same private bearer as the
[check mark](verified-mark.md). `GET` returns each price, the hours a buyer has it for, whether it is on sale
and its last ten changes. `POST {product, amount, reason}` sets one; `product` is
`coin_name`, `boost` or `presale`. The price is one row per product in
`mission_control_sale_price` (migrations `0229_admin_controls` and `0231_presale_price`), and every change
appends a `price.set` row to `social_operator_log` in the same transaction.

The migration has to be on the database before the code: without its tables no
name can be bought or settled. Use the page only once every older instance has
stopped: they ignore the prices and the bans set here. Rolling the migration back deletes the prices, the marks and
the banned names set here, so pause sales and copy those rows first.
