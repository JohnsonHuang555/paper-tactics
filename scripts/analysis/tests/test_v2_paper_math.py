"""V2-A: the v2.0 card table and decks used by docs/v2 (standard library only)."""
import importlib.util
import io
import unittest
from contextlib import redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
spec = importlib.util.spec_from_file_location("v2m", ROOT / "scripts" / "analysis" / "v2_paper_math.py")
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


class V2DeckTests(unittest.TestCase):
    def test_36_cards_with_approved_costs(self):
        self.assertEqual(len(m.CARDS), 36)
        cats = [v[1] for v in m.CARDS.values()]
        self.assertEqual(
            {c: cats.count(c) for c in set(cats)},
            {"MOVE": 8, "ATTACK": 9, "DEFENSE": 5, "TACTIC": 4, "RESOURCE": 5, "DISASTER": 5},
        )
        costs = {k: v[2] for k, v in m.CARDS.items()}
        self.assertEqual(costs["FULL_ADVANCE"], 5)
        self.assertEqual(costs["DECISIVE_BATTLE"], 6)
        self.assertEqual(costs["LAST_STAND"], 0)
        self.assertEqual(costs["EARTHQUAKE"], 6)

    def test_default_deck(self):
        d = m.DEFAULT_DECK
        self.assertEqual(sum(d.values()), 30)
        self.assertEqual(len(d), 21)
        self.assertAlmostEqual(sum(m.CARDS[c][2] * n for c, n in d.items()) / 30, 1.80)
        self.assertEqual(len(set(m.CARDS) - set(d)), 15)

    def test_test_decks_cover_the_other_15(self):
        rest = set(m.CARDS) - set(m.DEFAULT_DECK)
        covered = set().union(*(set(t) for t in m.TEST_DECKS.values()))
        self.assertTrue(rest <= covered)
        for name, deck in m.TEST_DECKS.items():
            self.assertEqual(sum(deck.values()), 30, name)
            self.assertTrue(set(deck) <= set(m.CARDS), name)

    def test_required_unit_types(self):
        army = {"KING"}
        invalid = {c for c in m.CARDS if not m.valid(c, army)}
        self.assertEqual(
            invalid,
            {"MARCH", "SWEEP", "FORTIFY", "REPOSITION", "ARROW_VOLLEY", "PRECISE_SHOT", "GALLOP",
             "CAVALRY_CHARGE"},
        )

    def test_draw_batch_terminates_and_conserves(self):
        import random

        p = m.Player(m.DEFAULT_DECK, {"KING"}, random.Random(1))
        for _ in range(40):
            p.draw(3)
        self.assertEqual(len(p.deck) + len(p.hand) + len(p.discard), 30)
        self.assertLessEqual(len(p.hand), 8)

    def test_report_runs(self):
        buf = io.StringIO()
        import sys

        argv = sys.argv
        sys.argv = ["x", "--n", "200"]
        try:
            with redirect_stdout(buf):
                m.main()
        finally:
            sys.argv = argv
        self.assertIn("預設牌組：30 張、21 種、平均 1.80 AP", buf.getvalue())


if __name__ == "__main__":
    unittest.main()
