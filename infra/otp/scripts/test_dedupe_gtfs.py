"""python3 -m unittest discover -s infra/otp/scripts -p 'test_*.py'"""

import csv
import importlib.util
import io
import os
import tempfile
import unittest
import zipfile

spec = importlib.util.spec_from_file_location("dedupe", os.path.join(os.path.dirname(__file__), "dedupe-gtfs.py"))
dedupe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dedupe)


def rows(path, name):
    with zipfile.ZipFile(path) as z:
        return list(csv.DictReader(io.TextIOWrapper(z.open(name), "utf-8-sig")))


def st(trip, t0):
    return f"{trip},{t0}:00:00,{t0}:00:00,A,1\n{trip},{t0}:10:00,{t0}:10:00,B,2\n"


class DedupeTest(unittest.TestCase):
    def feed(self, trips: str, stop_times: str, **extra) -> str:
        fd, path = tempfile.mkstemp(suffix=".zip")
        os.close(fd)
        files = {
            "trips.txt": "route_id,service_id,trip_id,trip_headsign,trip_short_name,block_id,shape_id\n" + trips,
            "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n" + stop_times,
            "calendar.txt": "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n"
                            "WD,1,1,1,1,1,0,0,20261207,20261213\n",
            "calendar_dates.txt": "service_id,date,exception_type\nSA,20261212,1\nSU,20261213,1\nWD,20261208,2\n",
            "stops.txt": "stop_id,stop_name,stop_lat,stop_lon\nA,A,0,0\nB,B,0,0\n",
            **extra,
        }
        with zipfile.ZipFile(path, "w") as z:
            for name, text in files.items():
                z.writestr(name, text)
        self.addCleanup(os.remove, path)
        return path

    def test_copies_on_other_days_become_one_trip_on_the_union_of_their_dates(self):
        path = self.feed("R,SA,T1,X,a,b1,S\nR,SU,T2,X,b,b2,S\nR,WD,T3,X,c,b3,S\nR,SA,T4,X,d,b4,S\n",
                         st("T1", "08") + st("T2", "08") + st("T3", "08") + st("T4", "09"))
        dedupe.dedupe(path)
        trips = {t["trip_id"]: t["service_id"] for t in rows(path, "trips.txt")}
        self.assertEqual(trips, {"T1": "SA+SU+WD", "T4": "SA"})
        self.assertEqual({r["trip_id"] for r in rows(path, "stop_times.txt")}, {"T1", "T4"})
        merged = sorted(r["date"] for r in rows(path, "calendar_dates.txt") if r["service_id"] == "SA+SU+WD")
        # Weekdays from calendar.txt minus the removed 8th, plus Saturday and Sunday.
        self.assertEqual(merged, ["20261207", "20261209", "20261210", "20261211", "20261212", "20261213"])
        self.assertEqual(len(rows(path, "calendar.txt")), 1)  # original services are kept untouched

    def test_exact_duplicates_on_the_same_service_are_dropped(self):
        path = self.feed("R,SA,T1,X,a,b1,S\nR,SA,T2,X,b,b2,S\n", st("T1", "08") + st("T2", "08"))
        dedupe.dedupe(path)
        self.assertEqual([t["service_id"] for t in rows(path, "trips.txt")], ["SA"])

    def test_different_headsign_times_or_blocks_are_kept_apart(self):
        path = self.feed(
            "R,SA,T1,X,a,b1,S\nR,SU,T2,Y,b,b2,S\n"  # other headsign
            "R,SA,T3,X,c,blk,S\nR,SU,T4,X,d,blk,S\n"  # a real block shared by two trips
            "R,SA,T5,X,e,b5,S\nR,SU,T6,X,f,b6,S\n",  # different times
            st("T1", "08") + st("T2", "08") + st("T3", "10") + st("T4", "10") + st("T5", "11") + st("T6", "12"))
        self.assertIn("nothing to merge", dedupe.dedupe(path))

    def test_trips_in_frequencies_are_left_alone(self):
        path = self.feed("R,SA,T1,X,a,b1,S\nR,SU,T2,X,b,b2,S\n", st("T1", "08") + st("T2", "08"),
                         **{"frequencies.txt": "trip_id,start_time,end_time,headway_secs\nT1,08:00:00,10:00:00,600\n"})
        self.assertIn("nothing to merge", dedupe.dedupe(path))


if __name__ == "__main__":
    unittest.main()
