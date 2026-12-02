from datetime import date

from _calendar import item_sport, month_bounds, months_to_fetch, normalize_sport, parse_calendar_items, save_planned


def test_months_to_fetch_rolls_over_year():
    assert months_to_fetch(date(2026, 12, 2)) == [(2026, 12), (2027, 1)]
    assert months_to_fetch(date(2026, 1, 31)) == [(2026, 1), (2026, 2)]


def test_month_bounds():
    assert month_bounds(2028, 2) == ("2028-02-01", "2028-02-29")


def test_parse_calendar_items_keeps_future_workouts_only():
    raw = {"calendarItems": [
        {"itemType": "workout", "id": 1, "date": "2026-12-01", "title": "Past"},
        {"itemType": "workout", "id": 2, "date": "2026-12-02", "title": "2x24min",
         "activityType": {"typeKey": "running"}, "distance": 12000, "duration": 4200},
        {"itemType": "activity", "id": 3, "date": "2026-12-03", "title": "Done run"},
        {"itemType": "workout", "date": "2026-12-04", "title": "No id"},
        {"itemType": "workout", "id": "5", "date": "2026-12-05T00:00:00", "workoutName": "Easy"},
    ]}
    assert parse_calendar_items(raw, "2026-12-02") == [
        (2, "2026-12-02", "2x24min", "running", 12.0, 4200),
        (5, "2026-12-05", "Easy", "", 0.0, 0),
    ]


def test_parse_calendar_items_handles_empty():
    assert parse_calendar_items(None, "2026-12-02") == []
    assert parse_calendar_items({}, "2026-12-02") == []


class FakeCursor:
    def __init__(self, log):
        self.log = log

    def execute(self, sql, params):
        self.log.append((" ".join(sql.split()), params))

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class FakeConn:
    def __init__(self):
        self.log = []
        self.committed = False

    def cursor(self):
        return FakeCursor(self.log)

    def commit(self):
        self.committed = True


def test_save_planned_upserts_and_prunes_only_future_rows_of_fetched_months():
    conn = FakeConn()
    fetched = {(2026, 12): [(2, "2026-12-03", "Run", "running", 10.0, 3600)]}
    n = save_planned(conn, fetched, "2026-12-02")

    assert n == 1
    assert conn.committed
    inserts = [p for sql, p in conn.log if sql.startswith("INSERT")]
    deletes = [(sql, p) for sql, p in conn.log if sql.startswith("DELETE")]
    assert inserts == [(2, "2026-12-03", "Run", "running", 10.0, 3600)]
    assert len(deletes) == 1
    sql, params = deletes[0]
    assert "date > %s" in sql  # today and earlier are never pruned
    assert params == ("2026-12-02", "2026-12-01", "2026-12-31", [2])


def test_save_planned_prunes_month_with_no_workouts():
    conn = FakeConn()
    save_planned(conn, {(2027, 1): []}, "2026-12-02")
    deletes = [p for sql, p in conn.log if sql.startswith("DELETE")]
    assert deletes == [("2026-12-02", "2027-01-01", "2027-01-31", [])]


def test_normalize_sport_maps_garmin_keys():
    assert normalize_sport("running") == "running"
    assert normalize_sport("trail_running") == "running"
    assert normalize_sport("TREADMILL_RUNNING") == "running"
    assert normalize_sport("strength_training") == "strength"
    assert normalize_sport("road_biking") == "cycling"
    assert normalize_sport("lap_swimming") == "swimming"
    assert normalize_sport("yoga") == "other"
    assert normalize_sport("") == ""
    assert normalize_sport(None) == ""


def test_item_sport_reads_any_garmin_field():
    assert item_sport({"sportTypeKey": "running"}) == "running"
    assert item_sport({"sportType": {"sportTypeId": 1, "sportTypeKey": "running"}}) == "running"
    assert item_sport({"activityType": {"typeKey": "strength_training"}}) == "strength"
    assert item_sport({"workoutType": "cycling"}) == "cycling"
    # first non-empty field wins; empty/unknown shapes fall through
    assert item_sport({"sportTypeKey": "", "activityType": {"typeKey": "running"}}) == "running"
    assert item_sport({"sportType": 5}) == ""
    assert item_sport({}) == ""


def test_parse_calendar_items_uses_garmin_sport_over_name():
    raw = {"calendarItems": [
        # A name with no running keyword: only the Garmin sport says it's a run.
        {"itemType": "workout", "id": 10, "date": "2026-12-04", "title": "Фартлек", "sportTypeKey": "running"},
        {"itemType": "workout", "id": 11, "date": "2026-12-05", "title": "Восстановительная"},
    ]}
    rows = parse_calendar_items(raw, "2026-12-02")
    assert [r[3] for r in rows] == ["running", ""]  # "" → client falls back to the name
