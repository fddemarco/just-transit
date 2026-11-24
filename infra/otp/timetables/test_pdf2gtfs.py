"""Unit tests for the PDF timetable parser, on synthetic word boxes (the operator PDFs are not committed).
Run: python3 -m unittest discover -s infra/otp/timetables"""

import unittest

from pdf2gtfs import (
    Corrections, LayoutError, Table, Trip, Word, cluster, merge, parse_stop_rows, parse_trip_rows, unwrap,
)

W, H = 20.0, 8.0  # a time cell's box
ABCD = ["a", "b", "c", "d"]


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


def trip_rows_page(tables, rows):
    """tables: x of each table's number column; rows: [(table, number|marker|None, [(col, time)])] one row each."""
    words = []
    for y, (ti, no, times) in enumerate(rows):
        x0 = tables[ti]
        if no:
            words.append(cell(x0, 20 + y * 12, no))
        words += [cell(x0 + 40 + c * 40, 20 + y * 12, t) for c, t in times]
    return words


class TripRows(unittest.TestCase):
    """Belgrano Norte / Roca style: one row per train, columns are stations, empty cells for short workings."""

    def test_short_trips_land_in_the_right_columns(self):
        words = trip_rows_page([50], [
            (0, "3001", [(0, "00:20"), (1, "00:26"), (2, "00:32"), (3, "00:37")]),
            (0, "3003", [(2, "02:45"), (3, "02:52")]),  # starts mid-line
        ])
        trips = parse_trip_rows(words, [Table(ABCD, 0)], "weekday", "t", no_fix(), "1")
        self.assertEqual([t.number for t in trips], ["3001", "3003"])
        self.assertEqual(trips[1].stop_times, [("c", 165), ("d", 172)])

    def test_column_count_must_match_stations(self):
        words = trip_rows_page([50], [(0, "3001", [(0, "00:20"), (1, "00:26"), (2, "00:32"), (3, "00:37")])])
        with self.assertRaises(LayoutError):
            parse_trip_rows(words, [Table([*ABCD, "e"], 0)], "weekday", "t", no_fix(), "1")

    def test_tables_side_by_side_are_split_at_number_columns(self):
        words = trip_rows_page([50, 300], [
            (0, "1001", [(0, "05:00"), (1, "05:05"), (2, "05:10")]),
            (1, "2001", [(0, "06:00"), (1, "06:07")]),
        ])
        trips = parse_trip_rows(words, [Table(["a", "b", "c"], 0), Table(["x", "y"], 1)], "weekday", "t",
                                no_fix(), "1")
        self.assertEqual([(t.number, t.direction, [s for s, _ in t.stop_times]) for t in trips],
                         [("1001", 0, ["a", "b", "c"]), ("2001", 1, ["x", "y"])])

    def test_continuation_marker_takes_the_number_from_the_same_row(self):
        # One page row: train 4693 a→c in table 0, continued (">>>>") c→e in table 1.
        words = [cell(50, 20, "4693"), cell(90, 20, "03:00"), cell(130, 20, "03:10"), cell(170, 20, "03:21"),
                 cell(300, 20, ">>>>"), cell(340, 20, "03:21"), cell(380, 20, "03:30"), cell(420, 20, "03:40"),
                 # another row, so that table 1 has a train-number column of its own
                 cell(300, 32, "4601"), cell(340, 32, "04:00"), cell(380, 32, "04:09"), cell(420, 32, "04:19")]
        tables = [Table(["a", "b", "c"], 0), Table(["c", "d", "e"], 0)]
        trips = merge(parse_trip_rows(words, tables, "weekday", "t", no_fix(), "1", continuation=">>>>"))
        by_no = {t.number: [s for s, _ in t.stop_times] for t in trips}
        self.assertEqual(by_no, {"4693": ["a", "b", "c", "d", "e"], "4601": ["c", "d", "e"]})


class NewerLayouts(unittest.TestCase):
    def test_dot_times_and_ignored_connection_column(self):
        # Zárate style: "04.06" times, and a trailing "connection to Retiro" column that is not a stop.
        words = trip_rows_page([50], [(0, "2504", [(0, "03:54"), (1, "04.06"), (2, "05:32"), (3, "05:42")])])
        (t,) = parse_trip_rows(words, [Table(["a", "b", "c", "-connection"], 1)], "weekday", "t", no_fix(), "1")
        self.assertEqual(t.stop_times, [("a", 234), ("b", 246), ("c", 332)])

    def test_bands_split_a_page_by_heading_phrases(self):
        from pdf2gtfs import bands

        def heading(y, text):
            return [Word(10 + i * 40, y - 4, 45 + i * 40, y + 4, tok) for i, tok in enumerate(text.split())]

        words = heading(10, "Trenes a Merlo") + [cell(100, 30, "08:00")] + heading(60, "Trenes a Marcos Paz") + [
            cell(100, 80, "09:00"), Word(300, 26, 330, 34, "Merlo")]  # a station label must not match the phrase
        spec = {"bands": [{"heading": "Trenes a Merlo", "service": "sunday"},
                          {"heading": "Trenes a Marcos Paz", "service": "sunday"}]}
        got = [[w.text for w in ws if TIME_LIKE(w.text)] for _, ws, _ in bands(spec, words, "t")]
        self.assertEqual(got, [["08:00"], ["09:00"]])


def TIME_LIKE(text: str) -> bool:
    return ":" in text


class Merge(unittest.TestCase):
    def test_same_train_in_two_pdfs_is_one_trip(self):
        trunk = Trip("weekday", 0, [("a", 480), ("b", 485), ("c", 490)], "2039", ["la-plata"])
        branch = Trip("weekday", 0, [("b", 485), ("c", 490), ("x", 498)], "2039", ["bosques"])
        (t,) = merge([trunk, branch])
        self.assertEqual(t.stop_times, [("a", 480), ("b", 485), ("c", 490), ("x", 498)])

    def test_disagreeing_pdfs_fail(self):
        a = Trip("weekday", 0, [("a", 480), ("b", 485)], "2039", ["la-plata"])
        b = Trip("weekday", 0, [("b", 487), ("x", 498)], "2039", ["bosques"])
        with self.assertRaises(LayoutError):
            merge([a, b])

    def test_junction_times_become_arrival_and_departure(self):
        a = Trip("weekday", 0, [("a", 180), ("ezeiza", 201)], "4693", ["ezeiza page 1 table 0"])
        b = Trip("weekday", 0, [("ezeiza", 204), ("x", 214)], "4693", ["ezeiza page 1 table 1"])
        (t,) = merge([a, b])
        self.assertEqual(t.stop_times, [("a", 180), ("ezeiza", 201), ("x", 214)])
        self.assertEqual(t.departures, {"ezeiza": 204})

    def test_same_number_on_different_days_is_not_merged(self):
        a = Trip("weekday", 0, [("a", 480), ("b", 485)], "2039", ["p1"])
        b = Trip("saturday", 0, [("a", 500), ("b", 505)], "2039", ["p3"])
        self.assertEqual(len(merge([a, b])), 2)


class StopRows(unittest.TestCase):
    """Urquiza style: rows are stations, columns are trains, two direction blocks split by a heading."""

    def page(self, block0, block1):
        words = []
        for b, (block, y0) in enumerate(((block0, 20), (block1, 200))):
            for c, column in enumerate(block):
                words += [cell(100 + c * 30, y0 + r * 12, t) for r, t in enumerate(column)]
        words.append(Word(10, 180, 60, 188, "Federico"))
        return words

    def tables(self, stops):
        return [Table(stops, 0), Table(stops[::-1], 1)]

    def test_two_blocks_two_directions(self):
        words = self.page(
            [["08:00", "08:03", "08:07"], ["08:10", "08:13", "08:17"]],
            [["08:05", "08:08", "08:12"]],
        )
        trips = parse_stop_rows(words, self.tables(["a", "b", "c"]), "Federico", "weekday", "t", no_fix(), "1")
        self.assertEqual([(t.direction, len(t.stop_times)) for t in trips], [(0, 3), (0, 3), (1, 3)])
        self.assertEqual([s for s, _ in trips[2].stop_times], ["c", "b", "a"])

    def test_row_count_must_match_stations(self):
        words = self.page([["08:00", "08:03"]], [["08:05", "08:08"]])
        with self.assertRaises(LayoutError):
            parse_stop_rows(words, self.tables(["a", "b", "c"]), "Federico", "weekday", "t", no_fix(), "1")

    def test_corrections_fix_a_typo_and_must_match(self):
        words = self.page([["09:49", "10:21", "10:13", "10:25"]], [["09:00", "09:05", "09:09", "09:12"]])
        with self.assertRaises(LayoutError):
            parse_stop_rows(words, self.tables(ABCD), "Federico", "weekday", "t", no_fix(), "1")
        fix = Corrections([{"page": 1, "table": 0, "trip_starts": "09:49", "stop": 3, "was": "10:13", "is": "10:23"}])
        trips = parse_stop_rows(words, self.tables(ABCD), "Federico", "weekday", "t", fix, "1")
        self.assertEqual(trips[0].stop_times[2], ("c", 623))
        fix.check_all_used()

    def test_stale_correction_fails(self):
        fix = Corrections([{"page": 1, "table": 0, "trip_starts": "07:00", "stop": 2, "was": "07:01", "is": "07:02"}])
        with self.assertRaises(LayoutError):
            fix.check_all_used()


if __name__ == "__main__":
    unittest.main()
