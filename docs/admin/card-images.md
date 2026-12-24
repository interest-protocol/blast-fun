# Take down a published card image

Unpublish it: `UPDATE mission_control_cards SET published_at = NULL WHERE card_id = '<id>';`
Our image is gone within about a minute, without a redeploy or a cache purge. The owner's next
share publishes it again. Copies that X and other sites already fetched stay out of our reach.

Keep `CARD_IMAGE_BLOB_ACCESS=private`. The store also holds previews of cards nobody has
published.
