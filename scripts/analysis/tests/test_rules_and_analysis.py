"""Correctness assertions for the Phase 0 analysis scripts.

Run from repo root:  python3 -m unittest discover -s scripts/analysis/tests -t scripts/analysis -v
"""
import inspect
import random
import re
import sys
import unittest
from math import comb
from pathlib import Path

HERE = Path(__file__).resolve().parents[1]
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))

import army_composition  # noqa: E402
import auto_deploy  # noqa: E402
import card_efficiency  # noqa: E402
import deck_probability as dp  # noqa: E402
import rulesets  # noqa: E402
from action_search import (Ctx, IllegalAction, Unit, apply_action, earliest, legal_actions,  # noqa: E402
                           make_state, move_dests, replay, unit)
from common import CELLS, DIAG, line_moves, manhattan_bfs_moves, step_moves, turns_reach, zoc_cells  # noqa: E402

V11 = rulesets.get("v1.1-original")
V12 = rulesets.get("v1.2-baseline")


# ------------------------------------------------------------------ ruleset config
class TestRulesetConsistency(unittest.TestCase):
    def test_deck_size_and_types(self):
        for v, rs in rulesets.RULESETS.items():
            self.assertEqual(sum(rs["deck"].values()), 30, v)
            self.assertEqual(len(rs["deck"]), 10, v)
            self.assertEqual(set(rs["deck"]), set(rulesets.CARD_IDS), v)
            self.assertEqual(len(rulesets.deck_list(rs)), 30, v)

    def test_v12_baseline_values(self):
        self.assertEqual(V12["units"]["KING"]["hp"], 4)
        self.assertEqual(V12["card_ap"]["PINCER"], 1)
        self.assertEqual(V12["card_ap"]["ARROW_VOLLEY"], 1)
        self.assertEqual(V12["deck"]["REPOSITION"], 3)
        self.assertEqual(V12["deck"]["MOBILIZE"], 3)
        self.assertEqual(V12["tactical_conversion"], dict(enabled=True, ap=0, per_turn=1))
        self.assertEqual(V12["volley_charge_generic"], "tactical_conversion")
        self.assertEqual(V12["draw"], dict(no_progress=20, max_turns=60, progress_mode="hpOnly"))
        self.assertEqual(V12["afk"]["consecutive_afk_timeouts"], 3)
        self.assertEqual(V12["turn"]["first_turn_draw"], 2)

    def test_v11_control_preserved(self):
        self.assertEqual(V11["units"]["KING"]["hp"], 3)
        self.assertEqual(V11["card_ap"]["PINCER"], 2)
        self.assertEqual(V11["card_ap"]["ARROW_VOLLEY"], 2)
        self.assertEqual(V11["deck"]["REPOSITION"], 2)
        self.assertEqual(V11["deck"]["MOBILIZE"], 4)
        self.assertFalse(V11["tactical_conversion"]["enabled"])

    def test_card_catalog_doc_matches_baseline(self):
        """docs/CARD_CATALOG.md v1.2 table must agree with rulesets.py."""
        text = (ROOT / "docs" / "CARD_CATALOG.md").read_text(encoding="utf-8")
        found = {}
        for m in re.finditer(r"^\| `([A-Z_]+)` \| [^|]+ \| [^|]+ \| (\d+) \| (\d+) \|", text, re.M):
            found[m.group(1)] = (int(m.group(2)), int(m.group(3)))
        self.assertEqual(set(found), set(rulesets.CARD_IDS))
        for c, (n, ap) in found.items():
            self.assertEqual(n, V12["deck"][c], c)
            self.assertEqual(ap, V12["card_ap"][c], c)

    def test_docs_king_hp_is_4(self):
        rules = (ROOT / "docs" / "GAME_RULES.md").read_text(encoding="utf-8")
        self.assertTrue(re.search(r"\| 王 \| 4 \| 1 \| 0 \| 1 \|", rules), "GAME_RULES unit table must list 王 HP 4")


# ------------------------------------------------------------------ army composition / auto deploy
class TestArmyComposition(unittest.TestCase):
    def test_enumeration_counts(self):
        s = army_composition.summarize("S0", army_composition.SCHEMES["S0 現行 步3/弓3/馬4, 20點"])
        self.assertEqual((s["total"], s["full_strength"], s["max_points"], s["saturated"]), (65, 12, 5, 17))
        self.assertEqual(s["max_cavalry_at_full_strength"], 2)

    def test_presets_legal(self):
        legal = {(x["I"], x["A"], x["C"]) for x in army_composition.enumerate_armies(army_composition.SCHEMES["S0 現行 步3/弓3/馬4, 20點"])}
        for t in [(2, 2, 2), (4, 1, 1), (0, 1, 4), (2, 4, 0), (4, 2, 0), (0, 4, 2), (4, 0, 2), (1, 1, 3)]:
            self.assertIn(t, legal)
        self.assertEqual(auto_deploy.validate(auto_deploy.BALANCED_PRESET, V12), [])

    def test_autofill_composition_unique_and_within_limits(self):
        for i in range(5):
            for a in range(5):
                for c in range(5):
                    if i + a + c > 6 or 3 * i + 3 * a + 4 * c > 20:
                        continue
                    add, _, n_final = auto_deploy.choose_additions({"INFANTRY": i, "ARCHER": a, "CAVALRY": c}, V12)
                    self.assertEqual(n_final, 1, (i, a, c))
                    fi, fa, fc = i + add["INFANTRY"], a + add["ARCHER"], c + add["CAVALRY"]
                    self.assertLessEqual(3 * fi + 3 * fa + 4 * fc, 20)
                    self.assertLessEqual(fi + fa + fc, 6)
                    self.assertTrue(max(fi, fa, fc) <= 4)

    def test_autofill_empty_is_balanced(self):
        add, _, _ = auto_deploy.choose_additions({}, V12)
        self.assertEqual((add["INFANTRY"], add["ARCHER"], add["CAVALRY"]), (2, 2, 2))
        self.assertEqual(auto_deploy.auto_complete([], V12), auto_deploy.BALANCED_PRESET)

    def test_auto_complete_positions(self):
        pc = army_composition.position_check(V12, random.Random(7), per_comp=6)
        self.assertGreater(pc["checked"], 300)
        self.assertEqual((pc["illegal"], pc["nondeterministic"], pc["moved_placed"]), (0, 0, 0))

    def test_king_auto_placement_center_then_left(self):
        self.assertEqual(auto_deploy.place_king(set()), (3, 0))
        self.assertEqual(auto_deploy.place_king({(3, 0)}), (2, 0))
        self.assertEqual(auto_deploy.place_king({(3, 0), (2, 0)}), (4, 0))

    def test_phase1c_formation_presets_match_gdd(self):
        expected = {"BALANCED": (2, 2, 2, 20), "DEFENSIVE": (4, 1, 1, 19),
                    "CAVALRY_RUSH": (0, 1, 4, 19), "ARCHER_PRESSURE": (2, 4, 0, 18)}
        cost = {"KING": 0, "INFANTRY": 3, "ARCHER": 3, "CAVALRY": 4}
        for name, army in auto_deploy.PRESETS.items():
            self.assertEqual(auto_deploy.validate(army, V12), [], name)
            n = {t: sum(1 for tt, _ in army if tt == t) for t in ("INFANTRY", "ARCHER", "CAVALRY")}
            got = (n["INFANTRY"], n["ARCHER"], n["CAVALRY"], sum(cost[t] for t, _ in army))
            self.assertEqual(got, expected[name], name)
            self.assertEqual(next(pos for t, pos in army if t == "KING"), (3, 0), name)
        self.assertIs(auto_deploy.PRESETS["BALANCED"], auto_deploy.BALANCED_PRESET)

    def test_auto_deploy_takes_no_enemy_information(self):
        self.assertEqual(list(inspect.signature(auto_deploy.auto_complete).parameters), ["placed", "rs"])


# ------------------------------------------------------------------ movement / parity / ZOC
class TestMovement(unittest.TestCase):
    def test_king_eight_and_corner(self):
        self.assertEqual(len(step_moves((3, 3), rulesets_dirs8())), 8)
        self.assertEqual(len(step_moves((0, 0), rulesets_dirs8())), 3)

    def test_archer_parity(self):
        for c in CELLS:
            reach = set(turns_reach(c, "archer"))
            self.assertTrue(all((x + y) % 2 == (c[0] + c[1]) % 2 for x, y in reach))
            self.assertEqual(len(reach), 25 if (c[0] + c[1]) % 2 == 0 else 24)
        self.assertEqual(len(turns_reach((0, 0), "archer_reposition")), 49)

    def test_cavalry_straight_no_turn_no_pass(self):
        d = set(line_moves((3, 1), 3))
        self.assertIn((3, 4), d)
        self.assertNotIn((4, 3), d)
        self.assertNotIn((3, 5), d)
        blocked = set(line_moves((3, 1), 3, occ=frozenset({(3, 3)})))
        self.assertIn((3, 2), blocked)
        self.assertNotIn((3, 4), blocked)
        self.assertIn((3, 5), set(line_moves((3, 1), 4)))

    def test_zoc_stop_and_leave(self):
        z = frozenset(zoc_cells([(4, 3)]))
        d = set(line_moves((3, 1), 3, zoc=z))
        self.assertEqual(d & {(3, 2), (3, 3), (3, 4)}, {(3, 2), (3, 3)})
        self.assertIn((3, 4), set(line_moves((3, 3), 3, zoc=z)))
        z2 = frozenset(zoc_cells([(4, 3), (4, 4)]))
        self.assertNotIn((3, 5), set(line_moves((3, 3), 3, zoc=z2)))

    def test_v10_cavalry_can_turn(self):
        self.assertIn((4, 3), set(manhattan_bfs_moves((3, 1), 3)))


def rulesets_dirs8():
    from common import DIRS8
    return DIRS8


# ------------------------------------------------------------------ sequential action search
def ctx12(base=(3, 6)):
    return Ctx(V12, base, cards=True)


def st(*units):
    return make_state(units)


class TestSequentialActionSearch(unittest.TestCase):
    def test_second_unit_passes_vacated_cell(self):
        s = st(Unit("A1", 0, "ARCHER", (3, 2), 2), Unit("C1", 0, "CAVALRY", (3, 1), 3), Unit("k1", 1, "KING", (0, 6), 4))
        s = s.__class__(s.units, 2, frozenset(), frozenset(), s.used)
        with self.assertRaises(IllegalAction):
            apply_action(ctx12(), s, ("MOBILIZE", "C1", (3, 4)))
        s1 = apply_action(ctx12(), s, ("BASIC_MOVE", "A1", (2, 3)))
        s2 = apply_action(ctx12(), s1, ("MOBILIZE", "C1", (3, 4)))
        self.assertEqual(unit(s2, "C1").pos, (3, 4))

    def test_first_move_blocks_second(self):
        s = st(Unit("A1", 0, "ARCHER", (2, 1), 2), Unit("C1", 0, "CAVALRY", (3, 1), 3), Unit("k1", 1, "KING", (0, 6), 4))
        s = s.__class__(s.units, 2, frozenset(), frozenset(), s.used)
        s1 = apply_action(ctx12(), s, ("BASIC_MOVE", "A1", (3, 2)))
        self.assertNotIn((3, 4), move_dests(s1, unit(s1, "C1"), "NORMAL"))

    def test_killing_infantry_removes_zoc_immediately(self):
        s = st(Unit("A1", 0, "ARCHER", (4, 1), 2), Unit("C1", 0, "CAVALRY", (3, 1), 3),
               Unit("i1", 1, "INFANTRY", (4, 3), 1), Unit("k1", 1, "KING", (0, 6), 4))
        s = s.__class__(s.units, 2, frozenset(), frozenset(), s.used)
        self.assertNotIn((3, 4), move_dests(s, unit(s, "C1"), "NORMAL"))
        s1 = apply_action(ctx12(), s, ("BASIC_ATTACK", "A1", "i1"))
        self.assertIsNone(unit(s1, "i1"))
        self.assertIn((3, 4), move_dests(s1, unit(s1, "C1"), "NORMAL"))

    def test_pincer_first_kill_cancels_second(self):
        s = st(Unit("C1", 0, "CAVALRY", (3, 2), 3), Unit("I1", 0, "INFANTRY", (2, 3), 4),
               Unit("a1", 1, "ARCHER", (3, 3), 2), Unit("k1", 1, "KING", (6, 6), 4))
        s = s.__class__(s.units, 2, frozenset(), frozenset(), s.used)
        s1 = apply_action(ctx12(), s, ("PINCER", (("C1", "a1"), ("I1", "a1"))))
        self.assertIsNone(unit(s1, "a1"))
        self.assertIn("C1", s1.attacked)
        self.assertNotIn("I1", s1.attacked)  # second attack not consumed
        self.assertEqual(s1.ap, 1)           # v1.2 PINCER = 1 AP

    def test_charge_into_base_wins_and_requires_target_otherwise(self):
        s = st(Unit("C1", 0, "CAVALRY", (3, 3), 3), Unit("k1", 1, "KING", (6, 6), 4))
        s = s.__class__(s.units, 2, frozenset(), frozenset(), s.used)
        with self.assertRaises(IllegalAction):
            apply_action(ctx12(), s, ("CAVALRY_CHARGE", "C1", (3, 5), None))
        s1 = apply_action(ctx12(), s, ("CAVALRY_CHARGE", "C1", (3, 6), None))
        self.assertEqual(s1.result, "BASE_CAPTURED")
        with self.assertRaises(IllegalAction):
            apply_action(ctx12(), s1, ("BASIC_MOVE", "C1", (2, 6)))

    def test_zoc_stop_on_base_still_captures(self):
        s = st(Unit("C1", 0, "CAVALRY", (3, 2), 3), Unit("i1", 1, "INFANTRY", (2, 6), 4), Unit("k1", 1, "KING", (6, 6), 4))
        s = s.__class__(s.units, 2, frozenset(), frozenset(), s.used)
        self.assertEqual(apply_action(ctx12(), s, ("GALLOP", "C1", (3, 6))).result, "BASE_CAPTURED")

    def test_king_death_stops_branch(self):
        s = st(Unit("I1", 0, "INFANTRY", (3, 5), 4), Unit("k1", 1, "KING", (3, 6), 3))
        s = s.__class__(s.units, 2, frozenset(), frozenset(), s.used)
        s1 = apply_action(ctx12(), s, ("HEAVY_STRIKE", "I1", "k1"))
        self.assertEqual(s1.result, "KING_KILLED")
        self.assertEqual(list(legal_actions(ctx12(), s1)), [])

    def test_one_move_one_attack_per_unit(self):
        s = st(Unit("I1", 0, "INFANTRY", (3, 3), 4), Unit("k1", 1, "KING", (6, 6), 4))
        s = s.__class__(s.units, 2, frozenset(), frozenset(), s.used)
        s1 = apply_action(ctx12(), s, ("BASIC_MOVE", "I1", (3, 4)))
        with self.assertRaises(IllegalAction):
            apply_action(ctx12(), s1, ("BASIC_MOVE", "I1", (3, 5)))

    def test_v11_pincer_costs_two(self):
        s = st(Unit("C1", 0, "CAVALRY", (3, 2), 3), Unit("I1", 0, "INFANTRY", (2, 3), 4), Unit("k1", 1, "KING", (3, 3), 3))
        s = s.__class__(s.units, 2, frozenset(), frozenset(), s.used)
        s1 = apply_action(Ctx(V11, (3, 6)), s, ("PINCER", (("C1", "k1"), ("I1", "k1"))))
        self.assertEqual(s1.ap, 0)

    def test_witness_k1_cavalry_second_hp4(self):
        """Earliest relaxed kill of a lone HP4 king by one cavalry as second player:
        own turn 2 (= player turn 4); witness must replay with the real HP."""
        ctx = Ctx(V12, (3, 6))
        starts = []
        for c in [(x, y) for y in (0, 1) for x in range(7)]:
            starts.append(make_state([Unit("C1", 0, "CAVALRY", c, 3), Unit("k1", 1, "KING", (3, 6), 5)]))
        found = earliest(ctx, starts, False, 4, want=[("KING", 4)])
        turn, (origin, turns) = found[("KING", 4)]
        self.assertEqual(turn, 2)
        real = make_state([Unit(u.uid, u.owner, u.type, u.pos, 4 if u.uid == "k1" else u.hp) for u in origin.units])
        s, t = replay(ctx, real, turns, False)
        self.assertEqual((s.result, t), ("KING_KILLED", 2))


# ------------------------------------------------------------------ deck / conversion
class TestDeckAndConversion(unittest.TestCase):
    def test_hypergeometric(self):
        self.assertAlmostEqual(dp.p_seen(3, 6), 1 - comb(27, 6) / comb(30, 6))
        self.assertAlmostEqual(dp.p_seen(30, 1), 1.0)

    def test_utility_definitions(self):
        self.assertFalse(dp.composition_based_card_utility("PINCER", (2, 2, 2), V11))
        self.assertTrue(dp.composition_based_card_utility("PINCER", (2, 2, 2), V12))
        self.assertFalse(dp.composition_based_card_utility("GALLOP", (2, 4, 0), V12))
        self.assertFalse(dp.ap_aware_card_utility("HEAVY_STRIKE", (2, 2, 2), 1, V12))
        self.assertTrue(dp.ap_aware_card_utility("HEAVY_STRIKE", (2, 2, 2), 2, V12))

    def test_conversion_draw_then_discard(self):
        rng = random.Random(1)
        hand = [(0, "ARROW_VOLLEY"), (1, "ASSAULT")]
        h, d, x, card = dp.tactical_conversion(hand, ["FORTIFY"], [], (0, "ARROW_VOLLEY"), False, rng, 2)
        self.assertEqual(card, "FORTIFY")
        self.assertEqual(sorted(c for _, c in h), ["ASSAULT", "FORTIFY"])
        self.assertEqual(x, ["ARROW_VOLLEY"])

    def test_conversion_cannot_redraw_source_and_reshuffles(self):
        rng = random.Random(1)
        h, d, x, card = dp.tactical_conversion([(0, "CAVALRY_CHARGE")], [], ["MARCH"], (0, "CAVALRY_CHARGE"), False, rng, 1)
        self.assertEqual(card, "MARCH")
        self.assertEqual(x, ["CAVALRY_CHARGE"])

    def test_conversion_rejections_change_nothing(self):
        rng = random.Random(1)
        hand, deck, disc = [(0, "ARROW_VOLLEY")], [], []
        for args in [((0, "ARROW_VOLLEY"), False), ((0, "ARROW_VOLLEY"), True)]:
            with self.assertRaises(dp.ConversionRejected):
                dp.tactical_conversion(hand, deck, disc, args[0], args[1], rng, 1)
        with self.assertRaises(dp.ConversionRejected):
            dp.tactical_conversion([(0, "ASSAULT")], ["MARCH"], [], (0, "ASSAULT"), False, rng, 1)
        self.assertEqual((hand, deck, disc), ([(0, "ARROW_VOLLEY")], [], []))

    def test_simulation_deterministic(self):
        a = dp.simulate(V12, (0, 4, 2), "spend", "utility", "once", random.Random(5), trials=50, turns=5)
        b = dp.simulate(V12, (0, 4, 2), "spend", "utility", "once", random.Random(5), trials=50, turns=5)
        self.assertEqual(a, b)


class TestCardEfficiency(unittest.TestCase):
    def test_zero_value_modes(self):
        z11 = [r for r in card_efficiency.analyse(V11) if "零收益" in r["verdict"]]
        z12 = [r for r in card_efficiency.analyse(V12) if "零收益" in r["verdict"]]
        self.assertEqual({(r["card"], r["mode"]) for r in z11},
                         {("PINCER", "唯一"), ("ARROW_VOLLEY", "專屬"), ("ARROW_VOLLEY", "通用"), ("CAVALRY_CHARGE", "通用")})
        self.assertEqual(z12, [])


# ------------------------------------------------------------------ committed outputs
class TestOutputs(unittest.TestCase):
    def test_reports_state_their_ruleset_and_do_not_overlap(self):
        out = HERE / "output"
        for v in ("v1.1-original", "v1.2-baseline"):
            files = sorted((out / v).glob("*.md"))
            self.assertGreaterEqual(len(files), 4, v)
            for f in files:
                head = f.read_text(encoding="utf-8").splitlines()[:4]
                self.assertTrue(any(f"`{v}`" in line for line in head), f)
        for f in (out / "comparison").glob("*.md"):
            self.assertIn("Ruleset", f.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()


# ------------------------------------------------------------------ shared fixtures for the TS engine
class TestSharedFixtures(unittest.TestCase):
    def test_ruleset_snapshot_matches_rulesets_py(self):
        import json
        import export_fixtures
        committed = json.loads((ROOT / "fixtures" / "ruleset" / "v1.2-baseline.json").read_text(encoding="utf-8"))
        self.assertEqual(committed, json.loads(json.dumps(export_fixtures.ruleset_snapshot())))
        self.assertEqual(sum(committed["deck"].values()), 30)
        self.assertEqual(committed["units"]["KING"]["hp"], 4)
