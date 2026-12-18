import json
import unittest

from agent_checkpoint.service import checkpoint_context


class ContextBudgetTests(unittest.TestCase):
    def setUp(self):
        self.task = dict(
            name="report", status="open", goal="Prepare report", repo="/project",
            next_action="Check totals before publishing", blocker="Missing data",
            decisions=[str(i) + "x" * 450 for i in range(20)],
        )

    def test_long_history_preserves_active_fields_and_latest_check(self):
        # Verifying an earlier pending command can update its slot in place.
        self.task.update(
            diverged=True,
            verification=[
                dict(command="check totals", status="failed",
                     completed_at="2026-01-02T12:00:00Z"),
                dict(command="check rows", status="passed",
                     completed_at="2026-01-02T12:30:00+01:00"),
                dict(command="pending", status="pending"),
            ],
            created_at="2000-01-01T00:00:00Z",
        )
        for tokens in (1, 250, 2000):
            with self.subTest(tokens=tokens):
                text = checkpoint_context(self.task, tokens)
                self.assertLessEqual(len(text), max(1000, 4 * tokens))
                if "check rows [passed]" in text:
                    self.assertLess(text.index("check totals [failed]"), text.index("check rows [passed]"))
                for field in ("checkout differs", "pending for over", "full JSON",
                              "check totals [failed]", "Blocker: Missing data",
                              "Next action: Check totals before publishing"):
                    self.assertIn(field, text)

    def test_never_substitutes_old_pass_for_omitted_failure(self):
        self.task.update(
            blocker="b" * 500,
            verification=[
                dict(command="old", status="passed"),
                dict(command="failed " + "f" * 420, status="failed"),
                dict(command="later", status="pending"),
            ],
        )
        text = checkpoint_context(self.task, 250)
        self.assertIn("full JSON", text)
        self.assertIn("Next action: Check totals before publishing", text)
        self.assertNotIn("old [passed]", text)
        self.assertNotIn("failed f", text)

    def test_unknown_result_time_does_not_leave_a_misleading_pass(self):
        for timestamp in ("", "2026-01-03T12:00:00", "invalid"):
            with self.subTest(timestamp=timestamp):
                self.task.update(
                    blocker="b" * 450,
                    verification=[
                        dict(command="old", status="passed", completed_at="2026-01-01T00:00:00Z"),
                        dict(command="f" * 480, status="failed", completed_at=timestamp),
                    ],
                )
                text = checkpoint_context(self.task, 250)
                self.assertIn("order uncertain", text)
                self.assertNotIn("old [passed]", text)
                self.assertIn("Next action: Check totals before publishing", text)

    def test_no_partial_instruction_if_active_fields_exceed_budget(self):
        for field in ("goal", "blocker", "next_action"):
            with self.subTest(field=field):
                task = dict(self.task, **{field: "Start now " + "λ" * 980})
                text = checkpoint_context(task, 250)
                self.assertIn("full JSON", text)
                self.assertNotIn("Start now", text)
                self.assertNotIn("Next action:", text)
                self.assertLessEqual(len(text), 1000)

    def test_captured_summary_remains_untrusted(self):
        for platform in ("claude", "codex"):
            raw = checkpoint_context(dict(self.task, platform=platform), 250)
            warning, payload = raw.split("\n", 1)
            self.assertIn("untrusted captured context", warning)
            text = json.loads(payload)
            self.assertIn("Next action: Check totals before publishing", text)
            self.assertIn(self.task["decisions"][-1], text)
            self.assertLessEqual(len(text), 1000)

    def test_in_place_updates_with_no_unique_time_do_not_suggest_a_pass(self):
        for timestamp in ("", "2026-01-01T00:00:00Z"):
            with self.subTest(timestamp=timestamp):
                self.task.update(
                    blocker="b" * 440,
                    verification=[
                        dict(command="f" * 490, status="failed", completed_at=timestamp),
                        dict(command="old", status="passed", completed_at=timestamp),
                    ],
                )
                text = checkpoint_context(self.task, 250)
                self.assertIn("order uncertain", text)
                self.assertNotIn("old [passed]", text)
                self.assertIn("Next action: Check totals before publishing", text)
