"""python3 -m unittest discover -s infra/otp/scripts -p 'test_*.py'"""

import csv
import importlib.util
import io
import os
import tempfile
import unittest
import zipfile

spec = importlib.util.spec_from_file_location("clip", os.path.join(os.path.dirname(__file__), "clip-gtfs.py"))
clip = importlib.util.module_from_spec(spec)
spec.loader.exec_module(clip)

BOX = (0.0, 0.0, 10.0, 10.0)  # left, bottom, right, top


def rows(path, name):
    with zipfile.ZipFile(path) as z:
        return list(csv.DictReader(io.TextIOWrapper(z.open(name), "utf-8-sig")))


class ClipTest(unittest.TestCase):
    def feed(self, files: dict) -> str:
        fd, path = tempfile.mkstemp(suffix=".zip")
        os.close(fd)
        with zipfile.ZipFile(path, "w") as z:
            for name, text in files.items():
                z.writestr(name, text)
        self.addCleanup(os.remove, path)
        return path

    def base(self, stop_times: str, **extra) -> str:
        return self.feed({
            "stops.txt": "stop_id,stop_name,stop_lat,stop_lon,parent_station\n"
                         "in1,A,1,1,\nin2,B,2,2,\nin3,C,3,3,\nout1,D,20,20,\nout2,E,30,30,\n"
                         "sta,Station,4,4,\nplat,Platform,4,4,sta\nexit,Exit,40,40,sta\n",
            "routes.txt": "route_id,route_type\nR1,3\nR2,3\nR3,1\n",
            "trips.txt": "route_id,service_id,trip_id,shape_id\nR1,S1,T1,SH1\nR2,S2,T2,SH2\nR3,S1,T3,\n",
            "shapes.txt": "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\nSH1,1,1,1\nSH2,20,20,1\n",
            "calendar_dates.txt": "service_id,date,exception_type\nS1,20261209,1\nS2,20261209,1\n",
            "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n" + stop_times,
            **extra,
        })

    def test_keeps_the_inside_part_and_drops_trips_that_never_enter(self):
        path = self.base(
            "T1,08:00:00,08:00:00,out1,1\nT1,08:05:00,08:05:00,in1,2\nT1,08:10:00,08:10:00,in2,3\n"
            "T1,08:15:00,08:15:00,out2,4\n"
            "T2,09:00:00,09:00:00,out1,1\nT2,09:10:00,09:10:00,out2,2\n"
            "T3,10:00:00,10:00:00,in3,1\nT3,10:05:00,10:05:00,plat,2\n")
        clip.clip(path, BOX)
        st = rows(path, "stop_times.txt")
        self.assertEqual([(r["trip_id"], r["stop_id"]) for r in st],
                         [("T1", "in1"), ("T1", "in2"), ("T3", "in3"), ("T3", "plat")])
        self.assertEqual({r["trip_id"] for r in rows(path, "trips.txt")}, {"T1", "T3"})
        self.assertEqual({r["route_id"] for r in rows(path, "routes.txt")}, {"R1", "R3"})
        self.assertEqual({r["shape_id"] for r in rows(path, "shapes.txt")}, {"SH1"})
        self.assertEqual({r["service_id"] for r in rows(path, "calendar_dates.txt")}, {"S1"})
        # The platform's station stays, and so does the station's exit, even though the exit is outside the box.
        self.assertEqual({r["stop_id"] for r in rows(path, "stops.txt")}, {"in1", "in2", "in3", "plat", "sta", "exit"})

    def test_a_trip_that_leaves_and_comes_back_keeps_only_its_longest_inside_run(self):
        path = self.base(
            "T1,08:00:00,08:00:00,in1,1\nT1,08:05:00,08:05:00,in2,2\nT1,08:10:00,08:10:00,out1,3\n"
            "T1,08:15:00,08:15:00,in3,4\nT1,08:20:00,08:20:00,in1,5\nT1,08:25:00,08:25:00,in2,6\n")
        clip.clip(path, BOX)
        self.assertEqual([r["stop_sequence"] for r in rows(path, "stop_times.txt")], ["4", "5", "6"])

    def test_stop_sequence_order_wins_over_row_order(self):
        path = self.base("T1,08:05:00,08:05:00,in2,2\nT1,08:00:00,08:00:00,in1,1\nT1,08:10:00,08:10:00,out1,3\n")
        clip.clip(path, BOX)
        self.assertEqual(sorted(r["stop_id"] for r in rows(path, "stop_times.txt")), ["in1", "in2"])

    def test_trip_rows_must_be_together(self):
        path = self.base("T1,08:00:00,08:00:00,in1,1\nT3,08:00:00,08:00:00,in1,1\nT1,08:05:00,08:05:00,in2,2\n")
        with self.assertRaises(ValueError):
            clip.clip(path, BOX)
        self.assertEqual(len(rows(path, "stop_times.txt")), 3)  # left untouched

    def test_bad_bbox(self):
        with self.assertRaises(ValueError):
            clip.bbox_of("10,0,0,10")


if __name__ == "__main__":
    unittest.main()
