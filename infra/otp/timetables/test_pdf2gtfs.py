"""Unit tests for the PDF timetable parser, on synthetic word boxes (the operator PDFs are not committed).
Run: python3 -m unittest discover -s infra/otp/timetables"""

import unittest

from pdf2gtfs import Corrections, LayoutError, Word, cluster, parse_stop_rows, parse_trip_rows, unwrap

W, H = 20.0, 8.0  # a time cell's box


def cell(x: float, y: float, text: str) -> Word:
    return Word(x - W / 2, y - H / 2, x + W / 2, y + H / 2, text)


def no_fix() -> Corrections:
    return Corrections([])


class ClusterAndUnwrap(unittest.TestCase):
    def test_cluster_splits_on_gaps(self):
        self.assertEqual(len(cluster([10, 10.4, 50, 50.2, 90], gap=5)), 3)

    def test_unwrap_crosses_midnight(self):
        self.assertEqual(unwrap([23 * 60 + 50, 23 * 60 + 58, 3], "t"), [1430, 1438, 1443])

    def test_unwrap_rejects_misassigned_cell(self):
        # 10:21 → 10:13 is not midnight: it would wrap to 34:13, a 1432 min hop.
        with self.assertRaises(LayoutError):
            unwrap([621, 613, 625], "t")


class TripRows(unittest.TestCase):
    """Belgrano Norte style: one row per train, columns are stations, empty cells for short workings."""

    COLS = [100, 140, 180, 220]

    def page(self, rows):
        words = []
        for y, (no, times) in enumerate(rows):
            words.append(cell(50, 20 + y * 12, no))
            words += [cell(self.COLS[c], 20 + y * 12, t) for c, t in times]
        return words

    def test_short_trips_land_in_the_right_columns(self):
        words = self.page([
            ("3001", [(0, "00:20"), (1, "00:26"), (2, "00:32"), (3, "00:37")]),
            ("3003", [(2, "02:45"), (3, "02:52")]),  # starts mid-line
        ])
        trips = parse_trip_rows(words, 4, 0, "weekday", "t", no_fix(), "1")
        self.assertEqual([t.number for t in trips], ["3001", "3003"])
        self.assertEqual(trips[1].stop_times, [(2, 165), (3, 172)])

    def test_reverse_direction_maps_columns_backwards(self):
        words = self.page([("3002", [(0, "00:30"), (1, "00:36"), (2, "00:40"), (3, "00:45")])])
        (trip,) = parse_trip_rows(words, 4, 1, "weekday", "t", no_fix(), "1")
        self.assertEqual([s for s, _ in trip.stop_times], [3, 2, 1, 0])

    def test_column_count_must_match_stations(self):
        words = self.page([("3001", [(0, "00:20"), (1, "00:26"), (2, "00:32"), (3, "00:37")])])
        with self.assertRaises(LayoutError):
            parse_trip_rows(words, 5, 0, "weekday", "t", no_fix(), "1")


class StopRows(unittest.TestCase):
    """Urquiza style: rows are stations, columns are trains, two direction blocks split by a heading."""

    def page(self, block0, block1):
        words = []
        for b, (block, y0) in enumerate(((block0, 20), (block1, 200))):
            for c, column in enumerate(block):
                words += [cell(100 + c * 30, y0 + r * 12, t) for r, t in enumerate(column)]
        words.append(Word(10, 180, 60, 188, "Federico"))
        return words

    def test_two_blocks_two_directions(self):
        words = self.page(
            [["08:00", "08:03", "08:07"], ["08:10", "08:13", "08:17"]],
            [["08:05", "08:08", "08:12"]],
        )
        trips = parse_stop_rows(words, 3, [0, 1], "Federico", "weekday", "t", no_fix(), "1")
        self.assertEqual([(t.direction, len(t.stop_times)) for t in trips], [(0, 3), (0, 3), (1, 3)])
        self.assertEqual([s for s, _ in trips[2].stop_times], [2, 1, 0])

    def test_row_count_must_match_stations(self):
        words = self.page([["08:00", "08:03"]], [["08:05", "08:08"]])
        with self.assertRaises(LayoutError):
            parse_stop_rows(words, 3, [0, 1], "Federico", "weekday", "t", no_fix(), "1")

    def test_corrections_fix_a_typo_and_must_match(self):
        words = self.page([["09:49", "10:21", "10:13", "10:25"]], [["09:00", "09:05", "09:09", "09:12"]])
        with self.assertRaises(LayoutError):
            parse_stop_rows(words, 4, [0, 1], "Federico", "weekday", "t", no_fix(), "1")
        fix = Corrections([{"page": 1, "block": 0, "trip_starts": "09:49", "stop": 3, "was": "10:13", "is": "10:23"}])
        trips = parse_stop_rows(words, 4, [0, 1], "Federico", "weekday", "t", fix, "1")
        self.assertEqual(trips[0].stop_times[2], (2, 623))
        fix.check_all_used()

    def test_stale_correction_fails(self):
        fix = Corrections([{"page": 1, "block": 0, "trip_starts": "07:00", "stop": 2, "was": "07:01", "is": "07:02"}])
        with self.assertRaises(LayoutError):
            fix.check_all_used()


if __name__ == "__main__":
    unittest.main()
