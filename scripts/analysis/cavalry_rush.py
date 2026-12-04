"""14.4 Cavalry Rush + 14.5 King Survivability — Sequential Atomic Action Search.

Run: python3 scripts/analysis/cavalry_rush.py [version ...]
Output: scripts/analysis/output/<version>/cavalry_rush.{md,json}

Every number here is a RELAXED-MODEL ESTIMATE (lower bound on the earliest
turn), not an exact earliest legal kill: defenders never act and card draw
order is ignored. See action_search.py docstring for the full list (R1-R4).
Every reported result comes with a witness action sequence that is re-applied
by action_search.replay() with the REAL king HP before it is written out.
"""
import sys
from itertools import permutations

import rulesets
from action_search import Ctx, State, Unit, apply_action, earliest, make_state, replay, turn_outcomes, unit
from common import header, save

DEPLOY = [(x, y) for y in (0, 1) for x in range(7)]

# enemy layouts (side 1). base is always (3,6) except where noted
SCENARIOS = {
    "K1 主帥獨守本陣": dict(base=(3, 6), king=(3, 6), foes=[]),
    "K2 主帥 + 步兵 (2,5)(4,5)": dict(base=(3, 6), king=(3, 6), foes=[("INFANTRY", (2, 5)), ("INFANTRY", (4, 5))]),
    "K3 主帥 + 步兵正前方 (3,5)": dict(base=(3, 6), king=(3, 6), foes=[("INFANTRY", (3, 5))]),
    "B1 主帥撤離到 (6,6)，本陣無守": dict(base=(3, 6), king=(6, 6), foes=[]),
    "B2 撤離 + 步兵守本陣兩側 (2,6)(4,6)": dict(base=(3, 6), king=(6, 6), foes=[("INFANTRY", (2, 6)), ("INFANTRY", (4, 6))]),
    "B3 撤離 + 步兵守本陣正前方 (3,5)": dict(base=(3, 6), king=(6, 6), foes=[("INFANTRY", (3, 5))]),
    "B4 撤離 + 步兵 (3,5)(2,6)(4,6) 三面守": dict(base=(3, 6), king=(6, 6), foes=[("INFANTRY", (3, 5)), ("INFANTRY", (2, 6)), ("INFANTRY", (4, 6))]),
}

ABBR = {"KING": "王", "INFANTRY": "步", "ARCHER": "弓", "CAVALRY": "馬"}


def build_starts(rs, sc, types, king_hp):
    starts = []
    for combo in permutations(DEPLOY, len(types)):
        if len(types) == 2 and types[0] == types[1] and combo[0] > combo[1]:
            continue
        us = [Unit(f"{t[0]}{i + 1}", 0, t, c, rs["units"][t]["hp"]) for i, (t, c) in enumerate(zip(types, combo))]
        us.append(Unit("k1", 1, "KING", sc["king"], king_hp))
        for j, (t, pos) in enumerate(sc["foes"], 1):
            us.append(Unit(f"i{j}", 1, t, pos, rs["units"][t]["hp"]))
        starts.append(make_state(us))
    return starts


def gl(k, first):
    return None if k is None else (2 * k - 1 if first else 2 * k)


def fmt_action(a):
    k = a[0]
    if k in ("BASIC_MOVE", "MOBILIZE", "GALLOP"):
        return f"{k}({a[1]}→{a[2]})"
    if k in ("BASIC_ATTACK", "ASSAULT", "HEAVY_STRIKE"):
        return f"{k}({a[1]}⚔{a[2]})"
    if k == "CAVALRY_CHARGE":
        return f"CHARGE({a[1]}→{a[2]}⚔{a[3]})" if a[3] else f"CHARGE({a[1]}→{a[2]})"
    if k == "REPOSITION":
        return "REPOSITION(" + ", ".join(f"{u}→{d}" for u, d in a[1]) + ")"
    return f"{k}(" + ", ".join(f"{x}⚔{t}" for x, t in a[1]) + ")"


def fmt_witness(origin, turns, first):
    mine = ", ".join(f"{u.uid}@{u.pos}" for u in origin.units if u.owner == 0)
    parts = [f"起點 {mine}"]
    for i, acts in enumerate(turns, 1):
        parts.append(f"T{gl(i, first)}: " + ("; ".join(fmt_action(a) for a in acts) or "（不行動）"))
    return " ｜ ".join(parts)


def verify(ctx, origin, turns, first, real_king_hp, expect):
    """Re-apply witness on a board whose king has the REAL hp. Returns own-turn of the win."""
    units = tuple(Unit(u.uid, u.owner, u.type, u.pos, real_king_hp if u.uid == "k1" else u.hp, u.shield) for u in origin.units)
    st = State(units, 0, frozenset(), frozenset(), origin.used)
    s, t = replay(ctx, st, turns, first)
    assert s.result == expect, (s.result, expect)
    return t


def run_search(version, sc_name, types, first, cards, max_turns, results, witnesses):
    rs = rulesets.get(version)
    sc = SCENARIOS[sc_name]
    ctx = Ctx(rs, sc["base"], cards=cards)
    king_at_base = sc["king"] == sc["base"]
    want = [("KING", th) for th in (3, 4, 5)] + ([] if king_at_base else ["BASE"])
    starts = build_starts(rs, sc, types, 5)
    found = earliest(ctx, starts, first, max_turns, want=want)
    row = {}
    for key in want:
        if key not in found:
            row[str(key)] = None
            continue
        turn, (origin, turns) = found[key]
        if key == "BASE":
            t = verify(ctx, origin, turns, first, 5, "BASE_CAPTURED")
        else:
            t = verify(ctx, origin, turns, first, key[1], "KING_KILLED")
        assert t <= turn, (t, turn)
        row[str(key)] = gl(t, first)
        witnesses.append(dict(version=version, scenario=sc_name, team="+".join(ABBR[x] for x in types), cards=cards,
                              seat="先手" if first else "後手", goal=("攻陷本陣" if key == "BASE" else f"斬首 HP{key[1]}"),
                              player_turn=gl(t, first), witness=fmt_witness(origin, turns[:t], first)))
    results.append(dict(version=version, scenario=sc_name, team="+".join(ABBR[x] for x in types), cards=cards,
                        seat="先手" if first else "後手", max_own_turns=max_turns, **row))


def max_damage_tables(version):
    """One 2-AP turn, attackers already positioned, target = enemy king (no counters)
    or a counter target. Cards limited by hand (explicit) — sequential search."""
    rs = rulesets.get(version)
    rows = []
    # attacker placements around a target at (3,3)
    MELEE = [(2, 3), (4, 3), (3, 2), (3, 4)]
    RANGED = [(1, 3), (5, 3), (3, 1), (3, 5), (1, 2), (5, 4)]

    def setup(att_types, target_type, shield, charge_cav=False):
        us, mi, ri = [], 0, 0
        for i, t in enumerate(att_types):
            if t == "ARCHER":
                pos = RANGED[ri]; ri += 1
            elif t == "CAVALRY" and charge_cav:
                pos = (3, 0)  # 3 cells from target: Charge to (3,2) then attack
            else:
                pos = MELEE[mi]; mi += 1
            us.append(Unit(f"{t[0]}{i + 1}", 0, t, pos, rs["units"][t]["hp"]))
        us.append(Unit("t1", 1, target_type, (3, 3), 99, shield))
        return make_state(us)

    def best(att_types, target_type, shield, hand, charge_cav=False):
        ctx = Ctx(rs, (6, 6), cards=True)
        ctx.card_limit = {c: hand.get(c, 0) for c in ctx.card_limit}
        st = setup(att_types, target_type, shield, charge_cav)
        seen, _ = turn_outcomes(ctx, st, rs["turn"]["ap"])
        mx, arg = 0, None
        for ek, (es, path) in seen.items():
            t = unit(es, "t1")
            d = 99 - t.hp
            if d > mx:
                mx, arg = d, path
        return mx, arg

    full_hand = {c: min(rs["deck"][c], 2) for c in rs["deck"]}  # any 2 copies of each (hand ≤ 8 is not binding for 2 AP)
    combos = [
        ("1 枚（步）", ["INFANTRY"]), ("2 枚（步+馬）", ["INFANTRY", "CAVALRY"]),
        ("3 枚（步+馬+步）", ["INFANTRY", "CAVALRY", "INFANTRY"]), ("4 枚（步×2+馬×2）", ["INFANTRY", "INFANTRY", "CAVALRY", "CAVALRY"]),
        ("2 枚弓", ["ARCHER", "ARCHER"]), ("4 枚（弓×2+步×2）", ["ARCHER", "ARCHER", "INFANTRY", "INFANTRY"]),
    ]
    for label, types in combos:
        for shield in (0, 1, 2):
            mx, arg = best(types, "KING", shield, full_hand)
            rows.append(dict(kind="vs_king_any_hand", attackers=label, shield=shield, max_hp_loss=mx,
                             line="; ".join(fmt_action(a) for a in (arg or ()))))
    named = [
        ("夾擊 + 破軍", ["INFANTRY", "CAVALRY", "INFANTRY"], {"PINCER": 1, "ASSAULT": 1}, False),
        ("萬箭齊發 + 破軍", ["ARCHER", "ARCHER", "INFANTRY"], {"ARROW_VOLLEY": 1, "ASSAULT": 1}, False),
        ("夾擊 ×2", ["INFANTRY", "CAVALRY", "INFANTRY", "CAVALRY"], {"PINCER": 2}, False),
        ("萬箭齊發 ×2", ["ARCHER", "ARCHER", "ARCHER", "ARCHER"], {"ARROW_VOLLEY": 2}, False),
        ("夾擊 + 萬箭齊發", ["INFANTRY", "INFANTRY", "ARCHER", "ARCHER"], {"PINCER": 1, "ARROW_VOLLEY": 1}, False),
        ("重擊", ["INFANTRY"], {"HEAVY_STRIKE": 1}, False),
        ("破軍 ×2", ["INFANTRY", "CAVALRY"], {"ASSAULT": 2}, False),
        ("鐵騎衝鋒 + 破軍", ["CAVALRY", "INFANTRY"], {"CAVALRY_CHARGE": 1, "ASSAULT": 1}, True),
        ("鐵騎衝鋒 + 夾擊", ["CAVALRY", "INFANTRY", "INFANTRY"], {"CAVALRY_CHARGE": 1, "PINCER": 1}, True),
    ]
    for label, types, hand, cc in named:
        ap_need = sum(rs["card_ap"][c] * n for c, n in hand.items())
        for target in ("KING", "INFANTRY"):
            att = types  # same attackers; vs INFANTRY only archers get the +1 counter
            for shield in (0, 2):
                mx, arg = best(att, target, shield, hand, cc)
                rows.append(dict(kind="named", combo=label, attackers="+".join(ABBR[t] for t in att), target=ABBR[target],
                                 shield=shield, hand_ap=ap_need, max_hp_loss=mx,
                                 line="; ".join(fmt_action(a) for a in (arg or ()))))
    return rows


K_SC = ("K1 主帥獨守本陣", "K2 主帥 + 步兵 (2,5)(4,5)", "K3 主帥 + 步兵正前方 (3,5)")
B_SC = ("B1 主帥撤離到 (6,6)，本陣無守", "B2 撤離 + 步兵守本陣兩側 (2,6)(4,6)", "B3 撤離 + 步兵守本陣正前方 (3,5)",
        "B4 撤離 + 步兵 (3,5)(2,6)(4,6) 三面守")


def quick_plan(versions):
    plan = []
    for v in versions:
        for sc in K_SC:
            for types in (["CAVALRY"], ["ARCHER"], ["INFANTRY"]):
                for cards in (True, False):
                    for first in (True, False):
                        plan.append((v, sc, types, first, cards, 7))
        for first in (True, False):
            plan.append((v, "K1 主帥獨守本陣", ["CAVALRY", "ARCHER"], first, True, 4))
        for sc in B_SC:
            for cards in (True, False):
                for first in (True, False):
                    plan.append((v, sc, ["CAVALRY"], first, cards, 7))
    return plan


def full_plan():
    v = rulesets.BASELINE
    plan = []
    for first in (True, False):
        plan.append((v, "K1 主帥獨守本陣", ["CAVALRY", "CAVALRY"], first, True, 4))
        for sc in K_SC[1:] + B_SC:
            plan.append((v, sc, ["CAVALRY", "ARCHER"], first, True, 4))
    return plan


def main(versions, full=False):
    results, witnesses = [], []
    plan = full_plan() if full else quick_plan(versions)
    if full:
        versions = [rulesets.BASELINE]
    for p in plan:
        run_search(*p, results, witnesses)

    for v in versions:
        rs = rulesets.get(v)
        R = [r for r in results if r["version"] == v]
        Wt = [w for w in witnesses if w["version"] == v]
        title = "Cavalry Rush — FULL (two-attacker scenarios)" if full else "Cavalry Rush & King Survivability — Sequential Atomic Action Search"
        L = header(title, v, [
            "**relaxed-model estimate**：防守方不行動（R1）；卡牌只受整副牌張數限制、忽略抽牌順序（R2）；"
            "戰術轉換與堅守陣地未建模（R3）；行軍/疾行/轉陣的通用效果併入調兵預算（R4）→ 結果是**最早回合的下限估計**，不是精確最早合法擊殺回合",
            "每個結果都附 witness 行動序列，並以**真實主帥 HP** 由 `action_search.replay()` 逐一重新驗證合法性後才輸出",
            "攻擊方棋子可從己方兩排任意格出發（多起點）；搜尋上限：單兵 7、雙兵 4 個己方回合",
            f"本版本卡牌 AP：夾擊 {rs['card_ap']['PINCER']}、萬箭齊發 {rs['card_ap']['ARROW_VOLLEY']}、鐵騎衝鋒 {rs['card_ap']['CAVALRY_CHARGE']}；"
            f"正式主帥 HP = {rs['units']['KING']['hp']}（表中 HP3/4/5 為比較）",
            "T = 全域玩家回合；先手第 k 個己方回合 = T(2k−1)，後手 = T(2k)；— = 搜尋上限內未達成"])
        L += ["## A. 斬首（主帥站在本陣 (3,6)）", "",
              "| 情境 | 攻擊方 | 卡牌 | 席次 | HP3 | HP4 | HP5 |", "|---|---|---|---|---:|---:|---:|"]
        for r in R:
            if not r["scenario"].startswith("K"):
                continue
            cells = [("T%d" % r[str(("KING", h))]) if r.get(str(("KING", h))) else "—" for h in (3, 4, 5)]
            L.append(f"| {r['scenario']} | {r['team']} | {'有' if r['cards'] else '無'} | {r['seat']} | " + " | ".join(cells) + " |")
        L += ["", "## B. 攻陷本陣（主帥已撤離）與斬首撤離的主帥 (6,6)", "",
              "| 情境 | 攻擊方 | 卡牌 | 席次 | 攻陷本陣 | 斬首 HP4 |", "|---|---|---|---|---:|---:|"]
        for r in R:
            if not r["scenario"].startswith("B"):
                continue
            b = r.get("BASE")
            k4 = r.get(str(("KING", 4)))
            L.append(f"| {r['scenario']} | {r['team']} | {'有' if r['cards'] else '無'} | {r['seat']} | {'T%d' % b if b else '—'} | {'T%d' % k4 if k4 else '—'} |")
        L += ["", "## C. Witness 行動序列（已驗證）", "",
              "以下列出每個情境 / 攻擊方 / 席次中**最早**結果的一條序列（有卡模式）。完整清單見 JSON。", ""]
        shown = set()
        for w in sorted(Wt, key=lambda w: (w["scenario"], w["team"], w["seat"], w["goal"])):
            if not w["cards"]:
                continue
            key = (w["scenario"], w["team"], w["seat"], w["goal"])
            if key in shown or w["goal"] not in ("斬首 HP4", "攻陷本陣", "斬首 HP3"):
                continue
            shown.add(key)
            L.append(f"- **{w['scenario']} · {w['team']} · {w['seat']} · {w['goal']} → T{w['player_turn']}**：{w['witness']}")
        L.append("")
        if full:
            save(v, "cavalry_rush_full.md", "\n".join(L) + "\n")
            save(v, "cavalry_rush_full.json", dict(version=v, results=R, witnesses=Wt))
            print(f"[{v}] FULL searches={len(R)} witnesses={len(Wt)}")
            continue
        dmg = max_damage_tables(v)
        L += ["## D. 單一回合（2 AP）最大 HP 損失 — 攻擊者已就位，依序結算", "",
              "手牌：每種卡最多 2 張（2 AP 下手牌上限不構成限制）。目標 HP 視為無限，只量測傷害量。", "",
              "| 攻擊者 | 目標護盾 0 | 護盾 1 | 護盾 2 | 達成方式（護盾 0） |", "|---|---:|---:|---:|---|"]
        any_rows = [d for d in dmg if d["kind"] == "vs_king_any_hand"]
        for att in dict.fromkeys(d["attackers"] for d in any_rows):
            vals = {d["shield"]: d for d in any_rows if d["attackers"] == att}
            L.append(f"| {att} → 主帥 | {vals[0]['max_hp_loss']} | {vals[1]['max_hp_loss']} | {vals[2]['max_hp_loss']} | {vals[0]['line']} |")
        L += ["", "### 指定組合", "", "| 組合 | 卡牌合計 AP | 攻擊者 | 目標 | 護盾 | 最大 HP 損失 | 序列 |", "|---|---:|---|---|---:|---:|---|"]
        for d in dmg:
            if d["kind"] != "named":
                continue
            ok = "" if d["hand_ap"] <= rs["turn"]["ap"] else "（超過 2 AP，只能用其中一部分）"
            L.append(f"| {d['combo']}{ok} | {d['hand_ap']} | {d['attackers']} | {d['target']} | {d['shield']} | {d['max_hp_loss']} | {d['line']} |")
        L.append("")
        save(v, "cavalry_rush.md", "\n".join(L) + "\n")
        save(v, "cavalry_rush.json", dict(version=v, results=R, witnesses=Wt, damage=dmg))
        print(f"[{v}] searches={len(R)} witnesses={len(Wt)}")


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    main(args or [rulesets.CONTROL, rulesets.BASELINE], full="--full" in sys.argv)
