"""Reference model of the timeout auto-completion (GAME_RULES §8.3, v1.2-baseline).

This is a *specification model* for analysis/tests, not the production engine.
Seat 0 coordinates: king row y=0, front row y=1. (Seat 1 = mirror y -> 6-y.)

Composition uniqueness (which unit counts to add) is proven by exhaustive
enumeration in army_composition.py. Position assignment here is a fixed,
deterministic procedure; tests check legality + determinism + "never moves
placed units", which is NOT a proof that the positions are tactically good.
"""
from itertools import product

TYPES = ("INFANTRY", "ARCHER", "CAVALRY")
BACK, FRONT = 0, 1
W = 7


def choose_additions(placed_counts, rs):
    """placed_counts: dict type->count (non-king). Returns (additions dict, tied_before_layer4, tied_after_all)."""
    u = rs["units"]
    budget = rs["army"]["budget"]
    max_n = rs["army"]["max_non_king"]
    p = tuple(placed_counts.get(t, 0) for t in TYPES)
    cost = tuple(u[t]["cost"] for t in TYPES)
    cap = tuple(u[t]["max"] for t in TYPES)
    cands = []
    for d in product(*(range(c + 1) for c in cap)):
        fin = tuple(a + b for a, b in zip(p, d))
        if any(f > c for f, c in zip(fin, cap)) or sum(fin) > max_n:
            continue
        pts = sum(f * c for f, c in zip(fin, cost))
        if pts > budget:
            continue
        types = sum(1 for f in fin if f > 0)
        cands.append(((pts, types, sum(d)), (min(fin), d), d))
    best3 = max(k for k, _, _ in cands)
    layer3 = [(k2, d) for k, k2, d in cands if k == best3]
    best5 = max(k2 for k2, _ in layer3)
    final = [d for k2, d in layer3 if k2 == best5]
    return dict(zip(TYPES, final[0])), len(layer3), len(final)


def _empty(cells, occ):
    return [c for c in cells if c not in occ]


def place_king(occ):
    cands = sorted(_empty([(x, BACK) for x in range(W)], occ), key=lambda c: (abs(c[0] - 3), c[0]))
    return cands[0] if cands else None


def auto_complete(placed, rs):
    """placed: list of (type, (x,y)) including optional ('KING', pos).
    Returns full list of (type, pos). Never moves or removes placed units."""
    occ = {pos for _, pos in placed}
    out = list(placed)
    king = next((pos for t, pos in placed if t == "KING"), None)
    non_king = [(t, pos) for t, pos in placed if t != "KING"]
    if not placed:
        return list(BALANCED_PRESET)
    if king is None:
        king = place_king(occ)
        if king is None:
            raise ValueError("no legal king cell")  # impossible when validation reserves one
        out.append(("KING", king))
        occ.add(king)
    counts = {t: sum(1 for tt, _ in non_king if tt == t) for t in TYPES}
    add, _, _ = choose_additions(counts, rs)
    deploy = [(x, y) for y in (BACK, FRONT) for x in range(W)]

    for _ in range(add["INFANTRY"]):
        kx, ky = king
        adj = [(kx + dx, ky + dy) for dx, dy in ((0, 1), (-1, 0), (1, 0), (0, -1))]
        adj = [c for c in adj if c in deploy]
        pri = _empty(adj, occ) + sorted(_empty([(x, FRONT) for x in range(W)], occ), key=lambda c: (abs(c[0] - 3), c[0])) \
            + sorted(_empty(deploy, occ), key=lambda c: (-c[1], abs(c[0] - 3), c[0]))
        c = pri[0]
        out.append(("INFANTRY", c))
        occ.add(c)
    for _ in range(add["ARCHER"]):
        arch = [pos for t, pos in out if t == "ARCHER"]
        even = sum(1 for x, y in arch if (x + y) % 2 == 0)
        want = 0 if even <= len(arch) - even else 1
        back = sorted(_empty([(x, BACK) for x in range(W)], occ), key=lambda c: ((c[0] + c[1]) % 2 != want, abs(c[0] - 3), c[0]))
        front = sorted(_empty([(x, FRONT) for x in range(W)], occ), key=lambda c: ((c[0] + c[1]) % 2 != want, abs(c[0] - 3), c[0]))
        c = (back + front)[0]
        out.append(("ARCHER", c))
        occ.add(c)
    for _ in range(add["CAVALRY"]):
        front = sorted(_empty([(x, FRONT) for x in range(W)], occ), key=lambda c: (-abs(c[0] - 3), c[0]))
        back = sorted(_empty([(x, BACK) for x in range(W)], occ), key=lambda c: (-abs(c[0] - 3), c[0]))
        c = (front + back)[0]
        out.append(("CAVALRY", c))
        occ.add(c)
    return out


def validate(army, rs):
    """Return list of violations (empty = legal)."""
    errs = []
    u = rs["units"]
    cells = [pos for _, pos in army]
    if len(set(cells)) != len(cells):
        errs.append("overlap")
    if any(not (0 <= x < W and y in (BACK, FRONT)) for x, y in cells):
        errs.append("outside deployment rows")
    kings = [pos for t, pos in army if t == "KING"]
    if len(kings) != 1:
        errs.append("king count")
    elif kings[0][1] != BACK:
        errs.append("king not on back row")
    for t in TYPES:
        if sum(1 for tt, _ in army if tt == t) > u[t]["max"]:
            errs.append(f"too many {t}")
    if sum(1 for t, _ in army if t != "KING") > rs["army"]["max_non_king"]:
        errs.append("too many units")
    if sum(u[t]["cost"] for t, _ in army) > rs["army"]["budget"]:
        errs.append("over budget")
    return errs


BALANCED_PRESET = [("KING", (3, 0)), ("INFANTRY", (2, 1)), ("INFANTRY", (4, 1)), ("ARCHER", (2, 0)),
                   ("ARCHER", (5, 0)), ("CAVALRY", (0, 1)), ("CAVALRY", (6, 1))]

# Phase 1C: the four confirmed formation presets as FIXED tables (seat 0 coordinates;
# seat 1 mirrors y -> 6 - y). Must stay identical to src/game/deployment/presets.ts
# (cross-validated through fixtures/cross-validation/deployment.json).
PRESETS = {
    "BALANCED": BALANCED_PRESET,
    "DEFENSIVE": [("KING", (3, 0)), ("INFANTRY", (2, 1)), ("INFANTRY", (3, 1)), ("INFANTRY", (4, 1)),
                  ("INFANTRY", (1, 1)), ("ARCHER", (4, 0)), ("CAVALRY", (6, 1))],
    "CAVALRY_RUSH": [("KING", (3, 0)), ("ARCHER", (4, 0)), ("CAVALRY", (0, 1)), ("CAVALRY", (6, 1)),
                     ("CAVALRY", (1, 1)), ("CAVALRY", (5, 1))],
    "ARCHER_PRESSURE": [("KING", (3, 0)), ("INFANTRY", (2, 1)), ("INFANTRY", (4, 1)), ("ARCHER", (1, 0)),
                        ("ARCHER", (2, 0)), ("ARCHER", (4, 0)), ("ARCHER", (5, 0))],
}

