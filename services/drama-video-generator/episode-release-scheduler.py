#!/usr/bin/env python3
"""Pure scheduling rules for the one-year drama series.

This module decides which episode numbers are due. It does not start GPU jobs,
authenticate admins, or publish videos. Those actions belong to the secured
application/worker layer.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from typing import Iterable


@dataclass(frozen=True)
class ReleasePlan:
    first_release_day: date
    initial_batch_size: int = 3
    daily_batch_size: int = 1
    final_episode: int | None = None

    def __post_init__(self) -> None:
        if self.initial_batch_size < 1 or self.daily_batch_size < 1:
            raise ValueError("Batch sizes must be positive.")
        if self.final_episode is not None and self.final_episode < self.initial_batch_size:
            raise ValueError("Final episode cannot be smaller than the initial batch.")


def due_episode_numbers(
    plan: ReleasePlan,
    today: date,
    completed_episode_numbers: Iterable[int],
    active_episode_numbers: Iterable[int] = (),
) -> list[int]:
    """Return missing due episode numbers in order, without duplicates.

    Day zero: episodes 1..initial_batch_size.
    Day one onward: daily_batch_size new episode(s) per calendar day.
    The final episode is inclusive. Existing completed/active numbers are
    excluded so callers can safely enqueue idempotently.
    """
    if today < plan.first_release_day:
        return []

    elapsed_days = (today - plan.first_release_day).days
    due_count = plan.initial_batch_size + elapsed_days * plan.daily_batch_size
    if plan.final_episode is not None:
        due_count = min(due_count, plan.final_episode)

    already_handled = set(completed_episode_numbers) | set(active_episode_numbers)
    return [
        episode_no
        for episode_no in range(1, due_count + 1)
        if episode_no not in already_handled
    ]


def next_episode_number(
    completed_episode_numbers: Iterable[int],
    final_episode: int | None = None,
) -> int | None:
    """Return the next sequential episode, or None when the series is finished.

    Gaps are not skipped: if 1, 2, 4 are complete, episode 3 is next.
    """
    completed = set(completed_episode_numbers)
    candidate = 1
    while candidate in completed:
        candidate += 1
    if final_episode is not None and candidate > final_episode:
        return None
    return candidate


def release_date_for_episode(plan: ReleasePlan, episode_no: int) -> date:
    """Calculate the planned release day for a numbered episode."""
    if episode_no < 1:
        raise ValueError("Episode numbers start at 1.")
    if episode_no <= plan.initial_batch_size:
        return plan.first_release_day
    offset = (episode_no - plan.initial_batch_size - 1) // plan.daily_batch_size + 1
    return plan.first_release_day + timedelta(days=offset)
