"""Export machine-readable fixtures shared with the TypeScript engine tests.

Run: python3 scripts/analysis/export_fixtures.py
Writes: fixtures/ruleset/v1.2-baseline.json
        fixtures/cross-validation/*.json

The Python model here is an INDEPENDENT reference implementation (Phase 0
analysis code). The TS engine must agree with it on the overlapping subset of
rules; disagreements are investigated against docs/GAME_RULES.md, never
"fixed" by changing game rules.
"""
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))

import rulesets  # noqa: E402
from action_search import Ctx, State, Unit, damage, earliest, make_state, replay  # noqa: E402
from cavalry_rush import SCENARIOS, build_starts  # noqa: E402
from common import CELLS, PROFILES, manhattan, zoc_cells  # noqa: E402

OUT = ROOT / "fixtures"
VERSION = rulesets.BASELINE

PROFILE_MAP = {  # TS (unitType, mode) -> python profile
    "KING/BASIC": "king", "INFANTRY/BASIC": "infantry", "ARCHER/BASIC": "archer",
    "ARCHER/REPOSITION": "archer_reposition", "CAVALRY/BASIC": "cavalry_basic",
    "CAVALRY/NORMAL": "cavalry_normal", "CAVALRY/GALLOP": "cavalry_gallop",
}


def key(c):
    return f"{c[0]},{c[1]}"


def sort_cells(cells):
    return sorted(cells, key=lambda c: (c[1], c[0]))


def dump(path, data, compact=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":")) if compact \
        else json.dumps(data, ensure_ascii=False, indent=1, sort_keys=True)
    path.write_text(text + "\n", encoding="utf-8")


def ruleset_snapshot():
    rs = rulesets.get(VERSION)
    return {
        "version": rs["version"],
        "board": {"width": 7, "height": 7},
        "units": {t: dict(hp=u["hp"], baseDamage=u["dmg"], cost=u["cost"], maxCount=u["max"]) for t, u in rs["units"].items()},
        "counters": sorted([[a, t, b] for (a, t), b in rs["counters"].items()]),
        "army": {"budget": rs["army"]["budget"], "maxNonKingUnits": rs["army"]["max_non_king"]},
        "deck": rs["deck"],
        "cardAp": rs["card_ap"],
        "turn": {"actionPoints": rs["turn"]["ap"], "firstTurnActionPoints": rs["turn"]["first_turn_ap"],
                 "initialHand": rs["turn"]["initial_hand"], "drawPerTurn": rs["turn"]["draw"],
                 "firstTurnDraw": rs["turn"]["first_turn_draw"], "handLimit": rs["turn"]["hand_limit"],
                 "turnSeconds": rs["turn"]["seconds"]},
        "draw": {"noProgressTurnLimit": rs["draw"]["no_progress"], "totalTurnLimit": rs["draw"]["max_turns"],
                 "progressMode": rs["draw"]["progress_mode"]},
        "afk": {"consecutiveAfkTimeoutLimit": rs["afk"]["consecutive_afk_timeouts"]},
        "tacticalConversion": {"enabled": rs["tactical_conversion"]["enabled"], "apCost": rs["tactical_conversion"]["ap"],
                               "perTurn": rs["tactical_conversion"]["per_turn"]},
    }


def movement():
    empty = {}
    for name, prof in PROFILE_MAP.items():
        empty[name] = {key(c): [key(d) for d in sort_cells(PROFILES[prof](c))] for c in CELLS}
    # single blocker on the same row/column (cavalry lines) — any owner
    blocked = {}
    for name in ("CAVALRY/NORMAL", "CAVALRY/GALLOP"):
        out = {}
        for c in CELLS:
            for b in CELLS:
                if b == c or (b[0] != c[0] and b[1] != c[1]):
                    continue
                out[f"{key(c)}|{key(b)}"] = [key(d) for d in sort_cells(PROFILES[PROFILE_MAP[name]](c, frozenset({b})))]
        blocked[name] = out
    # single ENEMY infantry anywhere (occupies its cell + projects ZOC)
    zoc = {}
    for name in ("CAVALRY/BASIC", "CAVALRY/NORMAL", "CAVALRY/GALLOP"):
        out = {}
        for c in CELLS:
            for inf in CELLS:
                if inf == c:
                    continue
                z = frozenset(zoc_cells([inf]))
                out[f"{key(c)}|{key(inf)}"] = [key(d) for d in sort_cells(PROFILES[PROFILE_MAP[name]](c, frozenset({inf}), z))]
        zoc[name] = out
    return {"emptyBoard": empty, "singleBlockerSameLine": blocked, "singleEnemyInfantry": zoc}


def attack():
    ranges = {"KING": ("CHEBYSHEV", 1, 1), "INFANTRY": ("MANHATTAN", 1, 1), "ARCHER": ("MANHATTAN", 2, 3), "CAVALRY": ("MANHATTAN", 1, 1)}
    out = {}
    for t, (metric, lo, hi) in ranges.items():
        per = {}
        for c in CELLS:
            cells = []
            for d in CELLS:
                if d == c:
                    continue
                dist = manhattan(c, d) if metric == "MANHATTAN" else max(abs(c[0] - d[0]), abs(c[1] - d[1]))
                if lo <= dist <= hi:
                    cells.append(d)
            per[key(c)] = [key(d) for d in sort_cells(cells)]
        out[t] = per
    return out


def damage_matrix():
    rs = rulesets.get(VERSION)
    types = ["KING", "INFANTRY", "ARCHER", "CAVALRY"]
    m = {}
    for a in types:
        for t in types:
            m[f"{a}>{t}"] = damage(rs, Unit("a", 0, a, (0, 0), 1), Unit("t", 1, t, (0, 1), 1), 0)
    return m


def witnesses():
    """Earliest no-card (BASIC actions only) wins found by the relaxed Python search,
    re-verified by Python replay with the real HP 4 king."""
    rs = rulesets.get(VERSION)
    out = []
    for sc_name, sc in SCENARIOS.items():
        ctx = Ctx(rs, sc["base"], cards=False)
        king_at_base = sc["king"] == sc["base"]
        for types in (["CAVALRY"], ["ARCHER"], ["INFANTRY"]):
            for first in (True, False):
                want = [("KING", 4)] + ([] if king_at_base else ["BASE"])
                starts = build_starts(rs, sc, types, rs["units"]["KING"]["hp"])
                found = earliest(ctx, starts, first, 7, king_thresholds=(4,), want=want)
                for goal in want:
                    if goal not in found:
                        continue
                    turn, (origin, turns) = found[goal]
                    s, t = replay(ctx, origin, turns, first)
                    expect = "BASE_CAPTURED" if goal == "BASE" else "KING_KILLED"
                    assert s.result == expect and t == turn, (sc_name, types, goal)
                    out.append({
                        "scenario": sc_name, "attackers": types, "firstPlayer": first,
                        "goal": expect, "ownTurns": turn,
                        "enemyBase": list(sc["base"]),
                        "units": [{"id": u.uid, "owner": u.owner, "type": u.type, "x": u.pos[0], "y": u.pos[1], "hp": u.hp}
                                  for u in origin.units],
                        "turns": [[_act(a) for a in acts] for acts in turns[:t]],
                    })
    return {"version": VERSION, "model": "relaxed (defender never acts), cards=False", "witnesses": out}


def _act(a):
    if a[0] == "BASIC_MOVE":
        return {"type": "BASIC_MOVE", "unitId": a[1], "destination": {"x": a[2][0], "y": a[2][1]}}
    if a[0] == "BASIC_ATTACK":
        return {"type": "BASIC_ATTACK", "unitId": a[1], "targetId": a[2]}
    raise ValueError(a)


def deployment():
    """Phase 1C: army enumeration, auto-complete composition and placement reference results."""
    import random
    from itertools import product as iproduct
    from army_composition import SCHEMES, enumerate_armies
    from auto_deploy import PRESETS, auto_complete, choose_additions, validate

    rs = rulesets.get(VERSION)
    cost = SCHEMES["S0 現行 步3/弓3/馬4, 20點"]
    armies = enumerate_armies(cost)
    budget = rs["army"]["budget"]
    comps = [(a["I"], a["A"], a["C"]) for a in armies]

    def can_add(i, a, c):
        u = i + a + c
        pts = 3 * i + 3 * a + 4 * c
        return u < rs["army"]["max_non_king"] and any(
            n < 4 and budget - pts >= k for n, k in ((i, 3), (a, 3), (c, 4)))

    additions = []
    for i, a, c in comps:
        add, _, _ = choose_additions({"INFANTRY": i, "ARCHER": a, "CAVALRY": c}, rs)
        additions.append({"placed": [i, a, c], "add": [add["INFANTRY"], add["ARCHER"], add["CAVALRY"]]})

    def enc(army):
        return [[t, x, y] for t, (x, y) in army]

    rng = random.Random(20261205)
    deploy = [(x, y) for y in (0, 1) for x in range(7)]
    cases = []
    for (i, a, c), k in iproduct(comps, range(4)):
        with_king = k % 2 == 0
        units = ["INFANTRY"] * i + ["ARCHER"] * a + ["CAVALRY"] * c
        rng.shuffle(units)
        cells = deploy[:]
        rng.shuffle(cells)
        placed = []
        if with_king:
            kx = rng.randrange(7)
            placed.append(("KING", (kx, 0)))
            cells.remove((kx, 0))
        else:
            back = [cc for cc in cells if cc[1] == 0]
            cells.remove(back[0])  # king slot reservation
        for t, pos in zip(units, cells):
            placed.append((t, pos))
        out = auto_complete(placed, rs)
        assert not validate(out, rs) and out[:len(placed)] == placed
        cases.append({"placed": enc(placed), "result": enc(out)})
    empty = auto_complete([], rs)
    presets = {}
    for name, army in PRESETS.items():
        assert not validate(army, rs), name
        presets[name] = enc(army)
    return {
        "version": VERSION,
        "coordinates": "seat 0 (y 0 = king row, y 1 = front); seat 1 mirrors y -> 6 - y",
        "summary": {
            "legalArmies": len(armies),
            "fullStrength": sum(1 for a in armies if a["units"] == rs["army"]["max_non_king"]),
            "maxPoints": sum(1 for a in armies if a["points"] == budget),
            "saturated": sum(1 for a in armies if not can_add(a["I"], a["A"], a["C"])),
        },
        "armies": [{"composition": [a["I"], a["A"], a["C"]], "cost": a["points"], "units": a["units"]} for a in armies],
        "additions": additions,
        "presets": presets,
        "emptyResult": enc(empty),
        "placementCases": cases,
    }


def main():
    dump(OUT / "ruleset" / f"{VERSION}.json", ruleset_snapshot())
    dump(OUT / "cross-validation" / "movement.json", movement(), compact=True)
    dump(OUT / "cross-validation" / "attack.json", attack())
    dump(OUT / "cross-validation" / "damage.json", damage_matrix())
    dump(OUT / "cross-validation" / "witnesses.json", witnesses())
    dump(OUT / "cross-validation" / "deployment.json", deployment())
    print("fixtures written to", OUT)


if __name__ == "__main__":
    main()
