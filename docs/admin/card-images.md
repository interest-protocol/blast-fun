# Take down a published card image

Unpublish it: `UPDATE mission_control_cards SET published_at = NULL WHERE card_id = '<id>';`
Our image is gone within about a minute, without a redeploy or a cache purge. The owner's next
share publishes it again. Copies that X and other sites already fetched stay out of our reach.

Keep `CARD_IMAGE_BLOB_ACCESS=private`. The store also holds previews of cards nobody has
published.

## A published profit picture

One that names a coin picture Blast stores goes by itself while that picture is covered. No shared cache
keeps any. To take one down by hand: its link ends in its id. Delete `pnl-cards/<id>.png` from the card
image store. Browsers, X and other sites keep the copies they already fetched.
