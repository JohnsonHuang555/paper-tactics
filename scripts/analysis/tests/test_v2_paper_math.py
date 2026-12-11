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
             "CAVALRY_CHARGE", "STRONGHOLD"},
        )
        # F01: STRONGHOLD needs any non-king type; one archer is enough
        self.assertTrue(m.valid("STRONGHOLD", {"KING", "ARCHER"}))
        # draw validity never depends on AP, position, range, full HP or targets: only types
        for c in ("PINCER", "SWAP_POSITIONS", "LIGHTNING", "FROST", "RESCUE", "HEAVENLY_FIRE"):
            self.assertTrue(m.valid(c, army), c)

    def test_draw_batch_terminates_and_conserves(self):
        import random

        p = m.Player(m.DEFAULT_DECK, {"KING"}, random.Random(1))
        for _ in range(40):
            p.draw(3)
        self.assertEqual(len(p.deck) + len(p.hand) + len(p.discard), 30)
        self.assertLessEqual(len(p.hand), 8)

    # ---------------------------------------------------------------- F02 draw-batch isolation
    def player(self, deck, discard=(), hand=(), army=frozenset({"KING", "INFANTRY"})):
        import random

        p = m.Player({}, set(army), random.Random(7), order=deck)
        p.discard = list(discard)
        p.hand = list(hand)
        return p

    def test_hand7_draw3_only_two_valid(self):
        p = self.player(["ATTACK", "GALLOP", "MOBILIZE", "GALLOP"], hand=["RETREAT"] * 7)
        got = p.draw(3)
        self.assertEqual(got, 2)  # deck exhausted after two valid cards, discard was empty
        self.assertEqual(p.hand, ["RETREAT"] * 7 + ["ATTACK"])  # 8th card
        self.assertEqual(p.burned, 1)  # MOBILIZE burned but counted
        self.assertEqual(p.discard, ["GALLOP", "MOBILIZE", "GALLOP"])  # isolation order
        self.assertEqual(p.total(), 11)

    def test_full_hand_and_deck_exhausted(self):
        p = self.player([], discard=["ATTACK", "ASSAULT"], hand=["RETREAT"] * 8)
        got = p.draw(3)
        # one reshuffle; both valid cards are burned (counted) and isolated; no second reshuffle
        self.assertEqual(got, 2)
        self.assertEqual(sorted(p.discard), ["ASSAULT", "ATTACK"])
        self.assertEqual(sorted(p.checked), ["ASSAULT", "ATTACK"])
        self.assertEqual(p.deck, [])

    def test_invalid_and_burned_mixed_never_rechecked(self):
        p = self.player(["GALLOP", "ATTACK"], discard=["GALLOP", "ASSAULT"], hand=["RETREAT"] * 8)
        got = p.draw(5)
        self.assertEqual(got, 2)
        # 2 in the deck + 2 reshuffled from the discard pile: every instance examined once;
        # the batch's own isolated cards never come back (no second reshuffle)
        self.assertEqual(len(p.checked), 4)
        self.assertEqual(p.total(), 12)

    def test_discard_all_invalid(self):
        p = self.player([], discard=["GALLOP", "REPOSITION", "ARROW_VOLLEY"])
        self.assertEqual(p.draw(2), 0)
        self.assertEqual(p.hand, [])
        self.assertEqual(sorted(p.discard), ["ARROW_VOLLEY", "GALLOP", "REPOSITION"])

    def test_regroup_cannot_redraw_its_discards(self):
        p = self.player([], discard=[], hand=["REGROUP", "ATTACK", "ASSAULT"])
        got = p.regroup(["ATTACK", "ASSAULT"])
        self.assertEqual(got, 0)  # the discards and REGROUP itself are isolated
        self.assertEqual(p.hand, [])
        self.assertEqual(p.discard, ["ATTACK", "ASSAULT", "REGROUP"])

    def test_resource_card_cannot_draw_itself(self):
        p = self.player([], discard=[], hand=["MILITARY_ORDER"])
        self.assertEqual(p.play_draw_card("MILITARY_ORDER", 2), 0)
        self.assertEqual(p.discard, ["MILITARY_ORDER"])
        p = self.player([], discard=["ATTACK"], hand=["SUPPLY"])
        self.assertEqual(p.play_draw_card("SUPPLY", 3), 1)
        self.assertEqual(p.hand, ["ATTACK"])
        self.assertEqual(p.discard, ["SUPPLY"])

    # ---------------------------------------------------------------- F08 discard order
    def test_military_order_with_redraw_source_last(self):
        p = self.player(["GALLOP", "ATTACK", "REPOSITION", "ASSAULT"], hand=["MILITARY_ORDER"])
        self.assertEqual(p.play_draw_card("MILITARY_ORDER", 2), 2)
        self.assertEqual(p.hand, ["ATTACK", "ASSAULT"])
        self.assertEqual(p.discard, ["GALLOP", "REPOSITION", "MILITARY_ORDER"])
        self.assertEqual(p.total(), 5)

    def test_supply_with_burn_source_last(self):
        hand = ["RETREAT"] * 7 + ["SUPPLY"]
        p = self.player(["ATTACK", "GALLOP", "ASSAULT", "MOBILIZE"], hand=hand)
        self.assertEqual(p.play_draw_card("SUPPLY", 3), 3)
        self.assertEqual(p.hand, ["RETREAT"] * 7 + ["ATTACK"])
        # GALLOP auto-discarded, ASSAULT and MOBILIZE burned (check order), SUPPLY last
        self.assertEqual(p.discard, ["GALLOP", "ASSAULT", "MOBILIZE", "SUPPLY"])
        self.assertEqual(p.total(), 12)

    def test_regroup_discards_redraw_source_order(self):
        p = self.player(["GALLOP", "MOBILIZE"], hand=["REGROUP", "ATTACK", "ASSAULT"])
        self.assertEqual(p.regroup(["ASSAULT", "ATTACK"]), 1)
        self.assertEqual(p.hand, ["MOBILIZE"])
        # REGROUP discards (declared order) → auto-discarded → source card
        self.assertEqual(p.discard, ["ASSAULT", "ATTACK", "GALLOP", "REGROUP"])
        self.assertEqual(p.total(), 5)

    def test_batch_never_draws_source_or_isolated(self):
        # deck empty, discard holds only an invalid card: reshuffle once, isolate it; neither the
        # resolving source nor the REGROUP discard can come back in this batch
        p = self.player([], discard=["GALLOP"], hand=["REGROUP", "ATTACK"])
        self.assertEqual(p.regroup(["ATTACK"]), 0)
        self.assertEqual(p.checked, ["GALLOP"])
        self.assertEqual(p.hand, [])
        self.assertEqual(p.discard, ["ATTACK", "GALLOP", "REGROUP"])
        p = self.player([], discard=["SUPPLY"], hand=["SUPPLY"])
        self.assertEqual(p.play_draw_card("SUPPLY", 3), 1)  # the OTHER Supply copy only
        self.assertEqual(p.hand, ["SUPPLY"])
        self.assertEqual(p.discard, ["SUPPLY"])
        self.assertEqual(p.total(), 2)

    def test_conservation_with_resource_plays(self):
        import random

        rng = random.Random(11)
        for army in ({"KING"}, {"KING", "ARCHER"}, {"KING", "INFANTRY", "ARCHER", "CAVALRY"}):
            p = m.Player(m.DEFAULT_DECK, army, rng)
            p.draw(5)
            for _ in range(80):
                p.draw(1)
                for card, n in (("MILITARY_ORDER", 2), ("SUPPLY", 3)):
                    if card in p.hand:
                        p.play_draw_card(card, n)
                if "REGROUP" in p.hand and len(p.hand) >= 2:
                    other = next(c for c in p.hand if c != "REGROUP")
                    p.regroup([other])
                if "SCOUT" in p.hand:
                    p.scout()
                self.assertEqual(p.total(), 30)
                self.assertLessEqual(len(p.hand), 8)
                if p.hand and rng.random() < 0.5:
                    c = p.hand.pop(0)
                    p.discard.append(c)

    def test_conservation_random(self):
        import random

        rng = random.Random(3)
        for army in ({"KING"}, {"KING", "CAVALRY"}, {"KING", "INFANTRY", "ARCHER", "CAVALRY"}):
            p = m.Player(m.DEFAULT_DECK, army, rng)
            p.draw(5)
            for _ in range(60):
                p.draw(rng.choice([1, 2, 3]))
                self.assertEqual(p.total(), 30)
                self.assertLessEqual(len(p.hand), 8)
                if p.hand and rng.random() < 0.6:
                    c = rng.choice(p.hand)
                    p.hand.remove(c)
                    p.discard.append(c)

    def test_core_test_deck(self):
        d = m.TEST_DECKS["V2_CORE_TEST"]
        self.assertEqual(sum(d.values()), 30)
        self.assertEqual(set(d), set(m.CORE_CARDS))
        self.assertEqual(len(m.CORE_CARDS), 12)
        # covers AP growth (0..3 AP), resource draws and invalid redraws (INFANTRY / CAVALRY)
        self.assertEqual({m.CARDS[c][2] for c in d}, {0, 1, 2, 3, 4})
        self.assertIn("MILITARY_ORDER", d)
        self.assertTrue(any(m.CARDS[c][3] for c in d))

    def test_burst_models(self):
        a = m.BURST_SCENARIOS["A：一枚步兵或騎兵貼近"]
        self.assertNotIn("PRECISE_SHOT", a)  # needs an archer
        self.assertNotIn("PINCER", a)  # needs two attackers
        self.assertEqual(m.min_ap_for(4, a), 4)
        self.assertEqual(m.best_damage(["ATTACK", "ATTACK", "ASSAULT"], 4, a), 4)
        self.assertEqual(m.best_damage(["ATTACK"] * 3, 4, a), 3)  # copies limited by the hand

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
