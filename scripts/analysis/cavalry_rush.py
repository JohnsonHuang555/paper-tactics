"""14.4 Cavalry Rush + 14.5 King Survivability (static-defender lower bounds).

Run: python3 scripts/analysis/cavalry_rush.py
Output: scripts/analysis/output/cavalry_rush.md / .json

IMPORTANT: these are *theoretical lower bounds* against a defender that does not
react (static board). They are NOT match results. Real games require the
Phase 1 engine + AI simulation (see BALANCE_SIMULATION_SPEC.md).

Turn numbering: "player turn" = global count of turns taken by either player.
First player's k-th own turn = player turn 2k-1 (turn 1 has 1 AP);
second player's k-th own turn = player turn 2k (always 2 AP).
"""
from itertools import product

from common import DIAG, DIRS4, DIRS8, W, line_moves, manhattan, save, step_moves, turns_reach, zoc_cells

# ---------------------------------------------------------------- Part A: base capture

SCENARIOS = {
    # name: dict(base, enemy pieces {cell: type}, note)
    "A1 理論下限：空棋盤、本陣無人": dict(base=(3, 6), enemy={}),
    "A2 合法開局：王站在本陣": dict(base=(3, 6), enemy={(3, 6): "K", (2, 5): "I", (4, 5): "I", (1, 6): "A", (5, 6): "A", (0, 5): "C", (6, 5): "C"}),
    "A3 主帥撤離到 (6,6)，本陣兩側無步兵": dict(base=(3, 6), enemy={(6, 6): "K", (0, 5): "I", (1, 5): "I", (5, 5): "A", (0, 6): "A"}),
    "A4 主帥撤離，步兵守在本陣兩側 (2,6)(4,6)": dict(base=(3, 6), enemy={(6, 6): "K", (2, 6): "I", (4, 6): "I", (0, 6): "A", (5, 5): "A"}),
    "A5 主帥撤離，步兵守在本陣正前方 (3,5)": dict(base=(3, 6), enemy={(6, 6): "K", (3, 5): "I", (0, 6): "A", (5, 5): "A"}),
    "A6 主帥撤離，步兵 (3,5)+(2,6)+(4,6) 三面守": dict(base=(3, 6), enemy={(6, 6): "K", (3, 5): "I", (2, 6): "I", (4, 6): "I"}),
    "A7 主帥撤離到角落，本陣在角落 (0,6)，步兵 (1,5)": dict(base=(0, 6), enemy={(6, 6): "K", (1, 5): "I"}),
}

REGIMES = [("無卡（每回合 1 格）", "cavalry_basic"), ("每回合 Normal Move 3 格", "cavalry_normal"),
           ("每回合疾行 4 格", "cavalry_gallop")]


def base_capture(sc, profile):
    base = sc["base"]
    enemy = sc["enemy"]
    occ = frozenset(enemy.keys())
    zoc = frozenset(zoc_cells([c for c, t in enemy.items() if t == "I"]))
    best = None
    for sx in range(W):
        for sy in (0, 1):
            d = turns_reach((sx, sy), profile, occ, zoc)
            if base in d:
                v = d[base]
                if best is None or v < best[0]:
                    best = (v, (sx, sy))
    return best


def mixed_regime(sc):
    """Own turn 1 Gallop (4), every later turn Normal Move (3)."""
    base, enemy = sc["base"], sc["enemy"]
    occ = frozenset(enemy.keys())
    zoc = frozenset(zoc_cells([c for c, t in enemy.items() if t == "I"]))
    best = None
    for sx in range(W):
        for sy in (0, 1):
            frontier = {(sx, sy)}
            seen = set(frontier)
            for turn in range(1, 12):
                nxt = set()
                for c in frontier:
                    for n in line_moves(c, 4 if turn == 1 else 3, occ, zoc):
                        nxt.add(n)
                if base in nxt:
                    if best is None or turn < best:
                        best = turn
                    break
                frontier = (nxt - seen) | frontier
                seen |= nxt
    return best


def gl(k, first):
    return None if k is None else (2 * k - 1 if first else 2 * k)


# ---------------------------------------------------------------- Part B: king kill DP


def in_range(t, p, k):
    m = manhattan(p, k)
    if t in ("I", "C"):
        return m == 1
    if t == "A":
        return 2 <= m <= 3
    return max(abs(p[0] - k[0]), abs(p[1] - k[1])) == 1


def move_options(t, p, occ, cards):
    """(dest, ap). Each unit moves at most once per turn."""
    opts = []
    if t == "I":
        opts += [(n, 1) for n in step_moves(p, DIRS4, occ)]
    elif t == "A":
        opts += [(n, 1) for n in step_moves(p, DIAG, occ)]
        if cards:  # 轉陣 exclusive: 8 directions
            opts += [(n, 1) for n in step_moves(p, DIRS8, occ)]
    elif t == "C":
        opts += [(n, 1) for n in line_moves(p, 1, occ)]
        if cards:  # 調兵/通用 Normal Move 3, 疾行 4
            opts += [(n, 1) for n in line_moves(p, 4, occ)]
    best = {}
    for n, ap in opts:
        best[n] = min(best.get(n, 9), ap)
    return list(best.items())


def attack_options(cards):
    # (ap, dmg vs king): basic 1/1, 破軍 1/2, 重擊 2/3
    return [(1, 1), (1, 2), (2, 3)] if cards else [(1, 1)]


def unit_turn_options(t, p, king, occ, cards):
    """All (newpos, ap, dmg) for one unit in one turn (<=1 move, <=1 attack, either order)."""
    res = {(p, 0): 0}
    atk = attack_options(cards)

    def add(np, ap, dmg):
        key = (np, ap)
        if res.get(key, -1) < dmg:
            res[key] = dmg

    if in_range(t, p, king):
        for ap, dmg in atk:
            add(p, ap, dmg)
    for np, map_ in move_options(t, p, occ, cards):
        add(np, map_, 0)
        # move then attack
        if in_range(t, np, king):
            for ap, dmg in atk:
                add(np, map_ + ap, dmg)
        # attack then move
        if in_range(t, p, king):
            for ap, dmg in atk:
                add(np, map_ + ap, dmg)
    if cards and t == "C":  # 鐵騎衝鋒: Normal Move (<=3) + basic attack, 1 AP total
        for np in line_moves(p, 3, occ):
            if in_range(t, np, king):
                add(np, 1, 1)
    return [(np, ap, d) for (np, ap), d in res.items()]


def king_kill(types, king, first, cards, max_own_turns=8, hp_cap=5):
    """Earliest own turn index at which cumulative damage >= HP, for HP 1..hp_cap.
    Attackers start anywhere in rows y=0,1 (multi-source). Static king, no defenders."""
    starts = [(x, y) for y in (0, 1) for x in range(W)]
    states = {}
    for combo in product(starts, repeat=len(types)):
        if len(set(combo)) == len(combo):
            states[combo] = 0
    earliest = {}
    for turn in range(1, max_own_turns + 1):
        ap_budget = 1 if (first and turn == 1) else 2
        nxt = {}
        for pos, dmg in states.items():
            per_unit = []
            for i, t in enumerate(types):
                occ = frozenset([king] + [q for j, q in enumerate(pos) if j != i])
                per_unit.append(unit_turn_options(t, pos[i], king, occ, cards))
            for choice in product(*per_unit):
                ap = sum(c[1] for c in choice)
                if ap > ap_budget:
                    continue
                np = tuple(c[0] for c in choice)
                if len(set(np)) != len(np):
                    continue
                nd = min(hp_cap, dmg + sum(c[2] for c in choice))
                if nxt.get(np, -1) < nd:
                    nxt[np] = nd
        states = nxt
        mx = max(states.values())
        for hp in range(1, hp_cap + 1):
            if hp not in earliest and mx >= hp:
                earliest[hp] = turn
    return earliest


def main():
    out = {"base_capture": {}, "king_kill": {}}
    L = ["# Cavalry Rush & King Survivability (generated)", "",
         "> 全部為**靜態防守者**下的理論下限（防守方不移動、不反擊），不是對戰勝率。", "",
         "## A. 騎兵攻陷本陣：最少己方回合數", "",
         "| 情境 | " + " | ".join(r for r, _ in REGIMES) + " | 第1回合疾行+之後Normal |", "|---|" + "---:|" * (len(REGIMES) + 1)]
    for name, sc in SCENARIOS.items():
        row = []
        out["base_capture"][name] = {}
        for rn, p in REGIMES:
            b = base_capture(sc, p)
            out["base_capture"][name][p] = b
            row.append("∞" if b is None else f"{b[0]}（先手 T{gl(b[0], True)} / 後手 T{gl(b[0], False)}）")
        mx = mixed_regime(sc)
        out["base_capture"][name]["mixed"] = mx
        row.append("∞" if mx is None else f"{mx}（T{gl(mx, True)}/T{gl(mx, False)}）")
        L.append(f"| {name} | " + " | ".join(row) + " |")
    L += ["", "T = 全域玩家回合編號。∞ = 在該靜態盤面上無法以騎兵移動終點落在本陣（需先擊殺守軍或敵方先移動）。", ""]

    L += ["## B. 擊殺主帥：最早全域玩家回合（靜態主帥站在 (3,6)，攻擊方從 y=0,1 任意位置出發）", "",
          "卡牌模式 = 假設需要的卡（調兵/疾行/轉陣/破軍/重擊/鐵騎衝鋒）每回合都在手上 → 絕對下限。", ""]
    teams = [("馬", ("C",)), ("弓", ("A",)), ("步", ("I",)), ("馬+馬", ("C", "C")), ("弓+弓", ("A", "A")), ("馬+弓", ("C", "A"))]
    L += ["| 攻擊方 | 卡牌 | 席次 | HP3 | HP4 | HP5 |", "|---|---|---|---:|---:|---:|"]
    for tname, types in teams:
        for cards in (False, True):
            for first in (True, False):
                e = king_kill(types, (3, 6), first, cards, max_own_turns=7 if len(types) == 1 else 5)
                key = f"{tname}|{'cards' if cards else 'nocards'}|{'first' if first else 'second'}"
                out["king_kill"][key] = e
                cells = []
                for hp in (3, 4, 5):
                    k = e.get(hp)
                    cells.append("—" if k is None else f"T{gl(k, first)}")
                L.append(f"| {tname} | {'有' if cards else '無'} | {'先手' if first else '後手'} | " + " | ".join(cells) + " |")
    L += ["", "— = 在搜尋上限內（單兵 7、雙兵 5 個己方回合）未達成。", ""]

    L += ["## C. 單一回合（2 AP）對主帥的最大傷害", "",
          "| 可攻擊主帥的己方棋子數 | 可用卡 | 最大傷害 | 組合 |", "|---:|---|---:|---|",
          "| 1 | 無 | 1 | 普攻 |", "| 1 | 破軍 | 2 | 破軍 |", "| 1 | 重擊 | 3 | 重擊（2 AP） |",
          "| 2 | 無 | 2 | 普攻×2 |", "| 2 | 破軍×1 | 3 | 破軍+普攻 |", "| 2 | 破軍×2 | 4 | 破軍×2 |",
          "| 2 | 夾擊 | 2 | 與普攻×2 相同 |", "| ≥3 | — | 4 | AP 上限 2，每次攻擊最多 +1 AP 效率 |", "",
          "推論：HP 3 → 1 枚在射程內的棋子 + 重擊即可一回合擊殺；HP 4 → 需 2 枚棋子 + 2 張破軍；HP 5 → 任何情況都無法一回合擊殺（每回合最多 4）。"]
    save("cavalry_rush.md", "\n".join(L) + "\n")
    save("cavalry_rush.json", {"base_capture": {k: {p: v for p, v in d.items()} for k, d in out["base_capture"].items()},
                               "king_kill": out["king_kill"]})
    print("\n".join(L))


if __name__ == "__main__":
    main()
