"""Offline regressions for the release order and for status publication after it."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import automatic


SHA = "b" * 40


class ReleaseOrderTest(unittest.TestCase):
    def release(self, candidate=(), staged_passes=True, searched=SHA):
        """Release SHA against a fake Vercel and return the steps that ran and the error, if any."""
        steps = []
        built = {
            "id": "dpl_new", "url": "blast-v2-new.vercel.app", "projectId": automatic.PROJECT_ID, "target": "production",
            "readyState": "READY", "gitSource": {"sha": SHA}, "meta": {"githubCommitSha": SHA}, **dict(candidate),
        }
        live = [{"id": "dpl_old", "ownerId": "team", "meta": {"githubCommitSha": "a" * 40}}]

        def provider(method, path, body=None):
            if method == "POST":
                self.assertEqual(body["gitSource"]["sha"], SHA)
                return {"id": "dpl_new"}
            record = {"gate": "partner-api-live", "skipped": "checked_on_staged_site", "commit": searched}
            return [{"type": "command"}, {"text": json.dumps(record, separators=(",", ":"))}]

        def run_step(run_dir, worktree, label, *command):
            steps.append((label, command[-1]) if label in ("staged", "hosted") else label)
            if label == "promote":
                live[0] = built
            if label in ("staged", "hosted"):
                (run_dir / f"{label}.log").write_text(json.dumps({
                    "gate": "partner-api-live", "commit": SHA, "candidateIngress": "actual-hosted-ingress",
                    "passed": staged_passes, "cleanupConfirmed": True, "checks": ["one"],
                }, separators=(",", ":")) + "\n")

        with TemporaryDirectory() as directory:
            run_dir = Path(directory) / "run"
            run_dir.mkdir()
            with (
                patch.object(automatic, "verify_project"),
                patch.object(automatic, "live_deployment", side_effect=lambda: live[0]),
                patch.object(automatic, "git"),
                patch.object(automatic, "provider", side_effect=provider),
                patch.object(automatic, "deployment", return_value=built),
                patch.object(automatic, "run_step", side_effect=run_step),
            ):
                try:
                    self.assertEqual(automatic.release(run_dir, Path(directory), SHA), "dpl_new")
                    error = None
                except automatic.ReleaseGateError as refused:
                    error = str(refused)
        return steps, error

    def test_staged_site_is_checked_before_promotion(self):
        steps, error = self.release()
        self.assertIsNone(error)
        self.assertEqual(steps, [
            "pull", "prepare", "install", ("staged", "https://blast-v2-new.vercel.app"), "promote",
            ("hosted", "https://www.blast.fun"),
        ])

    def test_failed_or_different_build_is_never_checked_or_promoted(self):
        for candidate in (
            {"readyState": "ERROR"}, {"target": None}, {"projectId": "other"},
            {"gitSource": {"sha": "c" * 40}}, {"meta": {"githubCommitSha": "c" * 40}},
        ):
            steps, error = self.release(candidate)
            self.assertIn("does not match", error)
            self.assertEqual(steps, ["pull", "prepare", "install"])

    def test_build_without_its_credential_search_is_never_promoted(self):
        steps, error = self.release(searched="c" * 40)
        self.assertIn("no record of its credential search", error)
        self.assertEqual(steps, ["pull", "prepare", "install"])

    def test_failed_staged_check_is_never_promoted(self):
        steps, error = self.release(staged_passes=False)
        self.assertIn("Partner API report failed", error)
        self.assertNotIn("promote", steps)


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
