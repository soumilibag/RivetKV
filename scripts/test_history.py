import unittest
from history import Operation as Op, linearizable


class RegisterTests(unittest.TestCase):
    def test_overlap_requires_backtracking(self):
        self.assertTrue(linearizable([Op(0, 4, "PUT", b"a"), Op(1, 3, "PUT", b"b"),
                                     Op(5, 6, "GET", b"a")]))

    def test_stale_and_future_reads(self):
        self.assertFalse(linearizable([Op(1, 2, "PUT", b"a"), Op(3, 4, "GET", None)]))
        self.assertFalse(linearizable([Op(1, 2, "GET", b"a"), Op(3, 4, "PUT", b"a")]))

    def test_empty_and_deleted(self):
        ops = [Op(1, 2, "PUT", b""), Op(3, 4, "GET", b""),
               Op(5, 6, "DELETE", None), Op(7, 8, "GET", None)]
        self.assertTrue(linearizable(ops))
        self.assertFalse(linearizable(ops + [Op(9, 10, "GET", b"")]))

    def test_impossible_read_order(self):
        self.assertFalse(linearizable([Op(1, 10, "PUT", b"a"), Op(2, 3, "GET", b"a"),
                                      Op(4, 5, "GET", None)]))

    def test_invalid(self):
        with self.assertRaises(ValueError):
            linearizable([Op(2, 1, "GET", None)])
        with self.assertRaises(ValueError):
            linearizable([Op(1, 2, "GET", None)] * 17)


if __name__ == "__main__":
    unittest.main()
