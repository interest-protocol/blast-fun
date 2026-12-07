"""Offline regression for status publication after a verified release."""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import automatic


class ReleaseStatusTest(unittest.TestCase):
    def test_failed_github_post_reuses_result(self):
        previous = "a" * 40
        head = "b" * 40
        deployment = "dpl_test"
        responses = {
            ("remote", "get-url", "origin"): f"https://github.com/{automatic.REPO}.git",
            ("fetch", "--no-tags", "origin", f"refs/heads/main:{automatic.REF}"): "",
            ("rev-parse", automatic.REF): head,
            ("rev-list", "--first-parent", "--reverse", f"{previous}..{head}"): head,
            ("rev-parse", f"{head}^1"): previous,
        }

        def attempt(sha, runs):
            self.assertEqual(sha, head)
            runs.mkdir(parents=True)
            return deployment

        with TemporaryDirectory() as directory:
            config = Path(directory)
            cursor = config / "main.cursor"
            cursor.write_text(previous + "\n")
            with (
                patch.multiple(automatic, CONFIG=config, CURSOR=cursor, WORKTREE=config / "candidate"),
                patch.object(automatic, "git", side_effect=lambda *args: responses[args]),
                patch.object(automatic, "attempt", side_effect=attempt) as release,
                patch.object(automatic, "verify_project"),
                patch.object(automatic, "verify_live"),
                patch.object(automatic, "status", side_effect=[OSError("GitHub unavailable"), None]) as status,
            ):
                with self.assertRaises(OSError):
                    automatic.release_main()
                self.assertEqual(cursor.read_text().strip(), previous)
                automatic.release_main()
                self.assertEqual(cursor.read_text().strip(), head)
                self.assertEqual(release.call_count, 1)
                self.assertEqual([call.args[:2] for call in status.call_args_list], [(head, "success")] * 2)
