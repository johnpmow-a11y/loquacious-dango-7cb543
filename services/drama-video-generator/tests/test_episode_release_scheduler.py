#!/usr/bin/env python3
"""Regression tests for episode-release-scheduler.py.

Run from the repository root:
    python -m unittest discover -s services/drama-video-generator/tests -v
"""
from datetime import date
import importlib.util
import sys
from pathlib import Path
import unittest

MODULE_PATH = Path(__file__).resolve().parents[1] / "episode-release-scheduler.py"
SPEC = importlib.util.spec_from_file_location("episode_release_scheduler", MODULE_PATH)
scheduler = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
sys.modules[SPEC.name] = scheduler
SPEC.loader.exec_module(scheduler)


class EpisodeReleaseSchedulerTests(unittest.TestCase):
    def setUp(self):
        self.start = date(2026, 12, 6)
        self.plan = scheduler.ReleasePlan(self.start, final_episode=365)

    def test_first_day_has_three_episodes(self):
        self.assertEqual(
            scheduler.due_episode_numbers(self.plan, self.start, []),
            [1, 2, 3],
        )

    def test_second_day_adds_episode_four(self):
        self.assertEqual(
            scheduler.due_episode_numbers(
                self.plan, date(2026, 12, 7), [1, 2, 3]
            ),
            [4],
        )

    def test_future_day_does_not_start_early(self):
        self.assertEqual(
            scheduler.due_episode_numbers(
                self.plan, date(2026, 12, 5), []
            ),
            [],
        )

    def test_active_episode_is_not_queued_twice(self):
        self.assertEqual(
            scheduler.due_episode_numbers(
                self.plan, date(2026, 12, 7), [1, 2, 3], [4]
            ),
            [],
        )

    def test_overdue_missing_episode_numbers_are_returned_in_order(self):
        self.assertEqual(
            scheduler.due_episode_numbers(
                self.plan, date(2026, 12, 9), [1, 2, 3, 5]
            ),
            [4, 6],
        )

    def test_next_episode_does_not_skip_a_gap(self):
        self.assertEqual(scheduler.next_episode_number([1, 2, 4], 365), 3)

    def test_series_stops_after_final_episode(self):
        self.assertIsNone(scheduler.next_episode_number(range(1, 366), 365))
        self.assertEqual(
            scheduler.due_episode_numbers(
                self.plan, date(2027, 12, 6), range(1, 366)
            ),
            [],
        )

    def test_release_dates(self):
        self.assertEqual(scheduler.release_date_for_episode(self.plan, 3), self.start)
        self.assertEqual(scheduler.release_date_for_episode(self.plan, 4), date(2026, 12, 7))
        self.assertEqual(scheduler.release_date_for_episode(self.plan, 5), date(2026, 12, 8))

    def test_invalid_plan_is_rejected(self):
        with self.assertRaises(ValueError):
            scheduler.ReleasePlan(self.start, initial_batch_size=0)
        with self.assertRaises(ValueError):
            scheduler.ReleasePlan(self.start, final_episode=2)


if __name__ == "__main__":
    unittest.main()
