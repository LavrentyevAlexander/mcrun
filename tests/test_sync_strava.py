"""Tests for the full-resync helpers in sync_strava.py."""
import pytest

from sync_strava import _is_stored_run, stale_activity_ids


def test_is_stored_run_needs_run_type_and_shoes():
    assert _is_stored_run({"type": "Run", "gear_id": "g1"})
    assert not _is_stored_run({"type": "Run", "gear_id": None})
    assert not _is_stored_run({"type": "Ride", "gear_id": "g1"})


def test_stale_ids_are_stored_runs_missing_from_strava():
    assert stale_activity_ids([1, 2, 3, 4], [1, 2, 4, 9]) == [3]


def test_nothing_stale_when_everything_is_back():
    assert stale_activity_ids([1, 2], [1, 2, 3]) == []
    assert stale_activity_ids([], []) == []


def test_suspiciously_small_fetch_aborts_instead_of_deleting():
    with pytest.raises(RuntimeError):
        stale_activity_ids(list(range(100)), list(range(40)))
