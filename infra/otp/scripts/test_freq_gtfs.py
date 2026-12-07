"""python3 -m unittest discover -s infra/otp/scripts -p 'test_*.py'"""

import csv
import importlib.util
import io
import os
import tempfile
import unittest
import zipfile

spec = importlib.util.spec_from_file_location("freq", os.path.join(os.path.dirname(__file__), "freq-gtfs.py"))
freq = importlib.util.module_from_spec(spec)
spec.loader.exec_module(freq)


def rows(path, name):
    with zipfile.ZipFile(path) as z:
        return list(csv.DictReader(io.TextIOWrapper(z.open(name), "utf-8-sig")))


def trip(tid, start_s, ride_s=600):
    a, b = freq.hms(start_s), freq.hms(start_s + ride_s)
    return f"{tid},{a},{a},A,1\n{tid},{b},{b},B,2\n"


class FreqTest(unittest.TestCase):
    def feed(self, trips: str, stop_times: str, **extra) -> str:
        fd, path = tempfile.mkstemp(suffix=".zip")
        os.close(fd)
        files = {
            "trips.txt": "route_id,service_id,trip_id,trip_headsign,trip_short_name,block_id,shape_id\n" + trips,
            "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n" + stop_times,
            "stops.txt": "stop_id,stop_name,stop_lat,stop_lon\nA,A,0,0\nB,B,0,0\n",
            **extra,
        }
        with zipfile.ZipFile(path, "w") as z:
            for name, text in files.items():
                z.writestr(name, text)
        self.addCleanup(os.remove, path)
        return path

    def test_an_evenly_spaced_run_becomes_one_template_with_its_headway(self):
        # 08:00, 08:10, 08:20, 08:30 every 10 min, then 08:45 off the beat, all with the same 10-min ride.
        ids = ["T1", "T2", "T3", "T4", "T5"]
        starts = [28800, 29400, 30000, 30600, 31500]
        path = self.feed("".join(f"R,S,{t},X,{t.lower()},b{t},SH\n" for t in ids),
                         "".join(trip(t, s) for t, s in zip(ids, starts)))
        freq.to_frequencies(path)
        self.assertEqual({t["trip_id"]: t["trip_short_name"] for t in rows(path, "trips.txt")},
                         {"T1": "headway:600", "T5": "t5"})
        self.assertEqual(rows(path, "frequencies.txt"), [
            {"trip_id": "T1", "start_time": "08:00:00", "end_time": "08:30:01", "headway_secs": "600", "exact_times": "1"}])
        self.assertEqual({r["trip_id"] for r in rows(path, "stop_times.txt")}, {"T1", "T5"})

    def test_different_ride_times_or_services_are_not_merged(self):
        path = self.feed("R,S,T1,X,a,b1,SH\nR,S,T2,X,b,b2,SH\nR,S,T3,X,c,b3,SH\n"
                         "R,S2,T4,X,d,b4,SH\nR,S,T5,X,e,b5,SH\n",
                         trip("T1", 28800) + trip("T2", 29400, ride_s=900) + trip("T3", 30000)
                         + trip("T4", 31200) + trip("T5", 31800))
        self.assertIn("no runs", freq.to_frequencies(path))

    def test_existing_frequencies_are_kept_and_their_trips_left_alone(self):
        existing = "trip_id,start_time,end_time,headway_secs\nT1,08:00:00,09:00:00,300\n"
        path = self.feed("R,S,T1,X,a,b1,SH\nR,S,T2,X,b,b2,SH\nR,S,T3,X,c,b3,SH\nR,S,T4,X,d,b4,SH\n",
                         trip("T1", 28800) + trip("T2", 29400) + trip("T3", 30000) + trip("T4", 30600),
                         **{"frequencies.txt": existing})
        freq.to_frequencies(path)
        self.assertEqual([(r["trip_id"], r["headway_secs"]) for r in rows(path, "frequencies.txt")],
                         [("T1", "300"), ("T2", "600")])

    def test_runs_split_where_the_headway_changes(self):
        starts = [0, 600, 1200, 1800, 2700, 3600, 4500]  # every 10 min, then every 15 min from 00:30
        ids = [f"T{i}" for i in range(len(starts))]
        self.assertEqual([(a, b, h) for a, b, h, _ in freq.runs(list(zip(starts, ids)))],
                         [(0, 1800, 600), (2700, 4500, 900)])


if __name__ == "__main__":
    unittest.main()
