import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from archive import Archive, history
from database import postgres
from registration import catalog, validate, preview, changes, PORTFOLIO


class RegistrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.coins = catalog()
        cls.coin = cls.coins[0]

    def test_api_projection(self):
        for c, api in zip(self.coins, preview(self.coins)):
            self.assertEqual(api["poolKey"], c["poolKey"])
            self.assertEqual(api.get("additionalTapePool"), c.get("additionalTapePool"))
            self.assertEqual(api["trackingStartedAtMs"], c["trackingStartedAtMs"])
            self.assertFalse({"verifiedCommunity", "postQuantum", "indexFromCheckpoint"} & api.keys())

    def test_invalid_registration(self):
        for fields in ({"decimals": 19}, {"coinType": "POP"}, {"poolKey": "bluefin:0x1"},
                       {"postQuantum": "bad"}, {"raiseIn": 4}, {"indexFromCheckpoint": 0},
                       {"additionalTapePool": self.coin["poolKey"]}):
            row = self.coin | fields
            with self.assertRaises(ValueError):
                validate([row], [row])
        with self.assertRaises(ValueError):
            validate([self.coin], self.coins + [self.coin])
        incomplete = self.coin.copy()
        del incomplete["indexFromCheckpoint"]
        with self.assertRaises(ValueError):
            validate([incomplete], [incomplete])

    def test_projection_is_repeatable_and_detects_conflicting_pins(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root/"src/candles").mkdir(parents=True)
            (root/"deploy").mkdir()
            (root/PORTFOLIO).mkdir(parents=True)
            (root/PORTFOLIO/"core-coins.ts").write_text("export const CORE_COINS = [\n] as const;\n")
            (root/"src/candles/legacy.rs").write_text(
                "const ECOSYSTEM: [Entry; 0] = [\n];\nconst SECONDARY: [Entry; 0] = [\n];\n")
            (root/"src/priced_coins.rs").write_text("assert_eq!(priced.iter().count(), 1);")
            (root/"deploy/priced-coins.mainnet.toml").write_text(
                '[[priced_coins]]\ncoin_type = "other"\nsymbol = "other"\n')
            for path, data in changes(self.coins, root, root).items():
                path.write_text(data)
            self.assertFalse(changes(self.coins, root, root))
            with self.assertRaises(ValueError):
                changes([self.coin | {"indexFromCheckpoint": 1}], root, root)

    def test_a_pin_that_lists_the_coin_without_a_market_takes_the_registration(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root/PORTFOLIO).mkdir(parents=True)
            core = root/PORTFOLIO/"core-coins.ts"
            row = '  { symbol: "' + self.coin["symbol"] + '", coinType: "' + self.coin["coinType"] + '"%s },\n'
            source = "export const CORE_COINS = [\n%s] as const;\n"
            with patch("registration.index_changes", return_value={}):
                core.write_text(source % (row % ""))
                pinned = changes([self.coin], root, root)[core]
                self.assertIn("...EXTERNAL_COINS,", pinned)
                self.assertNotIn(self.coin["coinType"], pinned)
                # The stale row goes from a pin that already reads the shared catalog too.
                core.write_text(source % ("  ...EXTERNAL_COINS,\n" + row % ""))
                pinned = changes([self.coin], root, root)[core]
                self.assertNotIn(self.coin["coinType"], pinned)
                self.assertEqual(pinned.count("...EXTERNAL_COINS,"), 1)
                core.write_text(source % (row % ', poolKey: "cetus:0x1"'))
                with self.assertRaises(ValueError):
                    changes([self.coin], root, root)

    def test_refuse_non_loopback_fixture(self):
        with self.assertRaises(ValueError):
            postgres("postgres://postgres:x@other:5432/mission_control_test", "", disposable=True)

    def test_reject_duplicate_and_discontinuous_history(self):
        coin = {**self.coin, "trackingStartedAtMs": 1704067200000}
        coin.pop("additionalTapePool", None)
        swap = dict(pool=coin["poolKey"][6:], before_sqrt_price="10", after_sqrt_price="11",
                    amount_in="1000", amount_out="99", fee_amount="1", atob=True, ref_amount="0")
        row = dict(checkpoint=10, tx_slot=1, event_slot=0, swap=swap, timestamp="2024-01-01T00:00:00Z",
                   sender="0x"+"1"*64, digest="first", fx=(200000000, 1704067199))
        self.assertEqual(history(coin, [row], 11)[0]["volume_usd"], "0.000000198")
        for extra in [row, row | {"tx_slot": 2, "digest": "other"}, row | {"checkpoint": 11}]:
            with self.assertRaises(ValueError):
                history(coin, [row, extra], 11)

    def test_a_listing_without_a_backfill_starts_at_its_checkpoint(self):
        coin = {**self.coin, "indexFromCheckpoint": 9, "trackingStartedAtMs": 1704067200000}
        coin.pop("additionalTapePool", None)
        with tempfile.TemporaryDirectory() as tmp:
            archive = Archive(Path(tmp))
            for time, start in (("2024-01-01T00:00:00Z", 9), ("2024-01-01T00:00:01Z", 0)):
                with patch.object(archive, "query", return_value={"checkpoint": {"timestamp": time}}):
                    self.assertEqual(archive.start(coin), start)
        swap = dict(pool=coin["poolKey"][6:], before_sqrt_price="10", after_sqrt_price="11",
                    amount_in="1000", amount_out="99", fee_amount="1", atob=True, ref_amount="0")
        row = dict(checkpoint=10, tx_slot=1, event_slot=0, swap=swap, timestamp="2024-01-01T00:05:00Z",
                   sender="0x"+"1"*64, digest="first", fx=(200000000, 1704067199))
        self.assertEqual(len(history(coin, [row], 11, 9)), 1)
        for start, checkpoint in ((0, 10), (9, 8)):
            with self.assertRaises(ValueError):
                history(coin, [row | {"checkpoint": checkpoint}], 11, start)

    def test_same_checkpoint_oracle_order(self):
        coin = self.coin.copy()
        coin.pop("additionalTapePool", None)
        with tempfile.TemporaryDirectory() as tmp:
            archive = Archive(Path(tmp))
            pool = {"object": {"asMoveObject": {"contents": {"json": {"current_sqrt_price": "8"}, "type": {"repr":
                "0x1eabed72c53feb3805120a081dc15963c204dc8d091542592abaf7a35689b2fb::pool::Pool<" +
                coin["coinType"] + ",0x2::sui::SUI>"}}}}}
            tx = {"digest": "test", "effects": {"timestamp": "t"}, "sender": {"address": "a"}}
            event = {"type": {"repr": pool["object"]["asMoveObject"]["contents"]["type"]["repr"].split("Pool<")[0] +
                              "SwapEvent"}, "json": {"pool": coin["poolKey"][6:], "after_sqrt_price": "8"}}
            with patch.object(archive, "query", return_value=pool), \
                 patch.object(archive, "transactions", return_value=[(tx, 3, i, event) for i in [0, 2]]), \
                 patch.object(archive, "pages", return_value={3: [tx]}), \
                 patch.object(archive, "observations", return_value=[(3, [((0, -1), 5), ((1, 1), 9)])]):
                self.assertEqual([r["fx"] for r in archive.fetch(coin, 4)], [5, 9])
                event["json"]["after_sqrt_price"] = "9"
                with self.assertRaisesRegex(ValueError, "pinned pool price"):
                    archive.fetch(coin, 4)


if __name__ == "__main__":
    unittest.main()
