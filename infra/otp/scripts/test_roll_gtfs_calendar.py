"""python3 -m unittest discover -s infra/otp/scripts -p 'test_*.py'"""

import csv
import datetime as dt
import importlib.util
import io
import os
import tempfile
import unittest
import zipfile

spec = importlib.util.spec_from_file_location("roll", os.path.join(os.path.dirname(__file__), "roll-gtfs-calendar.py"))
roll = importlib.util.module_from_spec(spec)
spec.loader.exec_module(roll)


def rows(z, name):
    return list(csv.DictReader(io.TextIOWrapper(z.open(name), "utf-8-sig")))


class RollTest(unittest.TestCase):
    def feed(self, calendar: str) -> str:
        fd, path = tempfile.mkstemp(suffix=".zip")
        os.close(fd)
        with zipfile.ZipFile(path, "w") as z:
            z.writestr("calendar.txt", calendar)
        self.addCleanup(os.remove, path)
        return path

    def test_every_service_runs_in_the_window_when_services_start_on_different_days(self):
        # Shape of the City's subte feed: weekend service starts two months before weekday service.
        path = self.feed(
            "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n"
            "WD,1,1,1,1,1,0,0,20140301,20211231\n"
            "SAT,0,0,0,0,0,1,0,20140103,20211231\n"
        )
        today = dt.date(2026, 12, 6)
        roll.main(path, today)
        with zipfile.ZipFile(path) as z:
            cal = {r["service_id"]: r for r in rows(z, "calendar.txt")}
            self.assertIn("+rolled-", rows(z, "feed_info.txt")[0]["feed_version"])
        for sid, r in cal.items():
            self.assertLessEqual(roll.parse(r["start_date"]), today - dt.timedelta(days=roll.LEAD_DAYS), sid)
            self.assertGreaterEqual(roll.parse(r["end_date"]), today + dt.timedelta(days=roll.MIN_AHEAD_DAYS), sid)
        # Whole weeks: weekday patterns are kept.
        self.assertEqual(roll.parse(cal["WD"]["start_date"]).weekday(), dt.date(2014, 3, 1).weekday())

    def test_short_feed_still_anchors_on_its_first_date(self):
        # Feb–Apr 2020 train feed: too short to anchor on a later start, so the old behaviour holds.
        path = self.feed(
            "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n"
            "A,1,1,1,1,1,0,0,20200201,20200430\n"
            "B,0,0,0,0,0,1,1,20200215,20200430\n"
        )
        today = dt.date(2026, 12, 6)
        roll.main(path, today)
        with zipfile.ZipFile(path) as z:
            cal = {r["service_id"]: r for r in rows(z, "calendar.txt")}
        self.assertLessEqual(roll.parse(cal["A"]["start_date"]), today - dt.timedelta(days=roll.LEAD_DAYS))


if __name__ == "__main__":
    unittest.main()
