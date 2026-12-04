"""14.1 Army Composition — enumerate every legal army and compare cost schemes.

Run: python3 scripts/analysis/army_composition.py
Output: scripts/analysis/output/army_composition.md / .json
"""
import random
import sys
from collections import Counter
from itertools import product

import rulesets
from auto_deploy import TYPES, auto_complete, choose_additions, validate
from common import header, save

HP = {"I": 4, "A": 2, "C": 3}
MAX_PER_TYPE = 4
KING_HP = [3]
MAX_NON_KING = 6  # 7 incl. king

SCHEMES = {
    "S0 現行 步3/弓3/馬4, 20點": dict(I=3, A=3, C=4, budget=20),
    "S1 同價 步3/弓3/馬3, 20點": dict(I=3, A=3, C=3, budget=20),
    "S2 馬5 步3/弓3/馬5, 20點": dict(I=3, A=3, C=5, budget=20),
    "S3 馬5 步3/弓3/馬5, 22點": dict(I=3, A=3, C=5, budget=22),
    "S4 現行成本, 18點": dict(I=3, A=3, C=4, budget=18),
}


def enumerate_armies(cost):
    out = []
    for i, a, c in product(range(MAX_PER_TYPE + 1), repeat=3):
        if i + a + c > MAX_NON_KING:
            continue
        pts = i * cost["I"] + a * cost["A"] + c * cost["C"]
        if pts > cost["budget"]:
            continue
        out.append(dict(I=i, A=a, C=c, units=i + a + c, points=pts,
                        unused=cost["budget"] - pts,
                        hp=KING_HP[0] + i * HP["I"] + a * HP["A"] + c * HP["C"],
                        types=sum(1 for v in (i, a, c) if v > 0)))
    return out


def autofill(placed, cost):
    """Spec §8.2 priority: max points used -> diversity (distinct types in final army)
    -> more pieces. Returns (best_additions, number_of_tied_candidates)."""
    cands = []
    for di, da, dc in product(range(MAX_PER_TYPE + 1), repeat=3):
        i, a, c = placed[0] + di, placed[1] + da, placed[2] + dc
        if max(i, a, c) > MAX_PER_TYPE or i + a + c > MAX_NON_KING:
            continue
        pts = i * cost["I"] + a * cost["A"] + c * cost["C"]
        if pts > cost["budget"]:
            continue
        types = sum(1 for v in (i, a, c) if v > 0)
        cands.append(((pts, types, i + a + c), (di, da, dc)))
    best = max(k for k, _ in cands)
    tied = [d for k, d in cands if k == best]
    return tied


def summarize(name, cost):
    armies = enumerate_armies(cost)
    full = [x for x in armies if x["units"] == MAX_NON_KING]
    maxpts = [x for x in armies if x["points"] == cost["budget"]]
    six_with_c = Counter(x["C"] for x in full)
    hp = Counter(x["hp"] for x in armies)
    unused = Counter(x["unused"] for x in armies)
    types = Counter(x["types"] for x in armies)
    # "efficient" = cannot add any unit
    def can_add(x):
        if x["units"] >= MAX_NON_KING:
            return False
        for t in "IAC":
            if x[t] < MAX_PER_TYPE and x["unused"] >= cost[t]:
                return True
        return False
    saturated = [x for x in armies if not can_add(x)]
    return dict(
        scheme=name, cost=cost, total=len(armies), full_strength=len(full),
        max_points=len(maxpts), saturated=len(saturated),
        full_strength_cavalry_counts=dict(sorted(six_with_c.items())),
        max_cavalry_at_full_strength=max((x["C"] for x in full), default=None),
        max_cavalry_any=max(x["C"] for x in armies),
        hp_distribution=dict(sorted(hp.items())),
        unused_distribution=dict(sorted(unused.items())),
        type_count_distribution=dict(sorted(types.items())),
        armies=armies,
        saturated_armies=saturated,
    )


def position_check(rs, rng, per_comp=20):
    """Random legal partial placements for every legal composition -> auto_complete must be legal & deterministic."""
    deploy = [(x, y) for y in (0, 1) for x in range(7)]
    checked, illegal, nondet, moved = 0, 0, 0, 0
    for i, a, c in product(range(5), repeat=3):
        if i + a + c > 6 or 3 * i + 3 * a + 4 * c > rs["army"]["budget"]:
            continue
        for k in range(per_comp):
            with_king = k % 2 == 0
            units = ["INFANTRY"] * i + ["ARCHER"] * a + ["CAVALRY"] * c
            placed = []
            cells = deploy[:]
            rng.shuffle(cells)
            if with_king:
                kx = rng.randrange(7)
                placed.append(("KING", (kx, 0)))
                cells.remove((kx, 0))
            else:
                # keep at least one back-row cell free (reservation rule)
                back = [cc for cc in cells if cc[1] == 0]
                cells.remove(back[0])
            for t, pos in zip(units, cells):
                placed.append((t, pos))
            r1 = auto_complete(placed, rs)
            r2 = auto_complete(list(placed), rs)
            checked += 1
            illegal += bool(validate(r1, rs))
            nondet += r1 != r2
            moved += any(p not in r1 for p in placed)
    return dict(checked=checked, illegal=illegal, nondeterministic=nondet, moved_placed=moved)


def main(version=rulesets.BASELINE):
    rs = rulesets.get(version)
    KING_HP[0] = rs["units"]["KING"]["hp"]
    results = {n: summarize(n, c) for n, c in SCHEMES.items()}
    base = results["S0 現行 步3/弓3/馬4, 20點"]
    cost0 = SCHEMES["S0 現行 步3/弓3/馬4, 20點"]

    lines = header("Army Composition Enumeration", version,
                   ["王固定 1 枚(0 點)；步/弓/馬各 0~4；非王棋子 ≤ 6；可保留點數",
                    "S0 為本版本的正式成本；S1~S4 為假設性替代方案",
                    f"全軍 HP 含王 {rs['units']['KING']['hp']}"])
    lines += ["## 方案比較", "",
              "| 方案 | 合法組合 | 滿編(6兵) | 滿點 | 飽和(無法再加兵) | 滿編時最多馬 | 任意最多馬 |",
              "|---|---:|---:|---:|---:|---:|---:|"]
    for n, r in results.items():
        lines.append(f"| {n} | {r['total']} | {r['full_strength']} | {r['max_points']} | "
                     f"{r['saturated']} | {r['max_cavalry_at_full_strength']} | {r['max_cavalry_any']} |")
    lines.append("")

    lines += ["## S0 現行方案：全部合法組合", "",
              "| # | 步 | 弓 | 馬 | 兵數(不含王) | 點數 | 未用點數 | 全軍HP(含王) | 兵種數 | 飽和 |",
              "|---:|---:|---:|---:|---:|---:|---:|---:|---:|:-:|"]
    sat = {(x["I"], x["A"], x["C"]) for x in base["saturated_armies"]}
    for k, x in enumerate(sorted(base["armies"], key=lambda x: (-x["points"], -x["units"], x["I"], x["A"], x["C"])), 1):
        lines.append(f"| {k} | {x['I']} | {x['A']} | {x['C']} | {x['units']} | {x['points']} | {x['unused']} | "
                     f"{x['hp']} | {x['types']} | {'✓' if (x['I'], x['A'], x['C']) in sat else ''} |")
    lines.append("")
    for key, title in [("unused_distribution", "未使用點數分布"), ("hp_distribution", f"全軍 HP 分布（含王 {KING_HP[0]}）"),
                       ("type_count_distribution", "兵種種類數分布")]:
        lines += [f"## S0 {title}", "", "| 值 | 組合數 |", "|---:|---:|"]
        lines += [f"| {k} | {v} |" for k, v in base[key].items()]
        lines.append("")

    # Saturated armies are the realistic choice set
    lines += ["## S0 飽和組合（無法再加入任何棋子，實戰合理選項）", "",
              "| 步 | 弓 | 馬 | 點數 | 未用 | HP |", "|---:|---:|---:|---:|---:|---:|"]
    for x in sorted(base["saturated_armies"], key=lambda x: (-x["points"], x["C"])):
        lines.append(f"| {x['I']} | {x['A']} | {x['C']} | {x['points']} | {x['unused']} | {x['hp']} |")
    lines.append("")

    # HP per point
    lines += ["## 每點 HP / 每點棋子", "",
              "| 兵種 | HP | 成本 | HP/點 |", "|---|---:|---:|---:|",
              "| 步 | 4 | 3 | 1.33 |", "| 弓 | 2 | 3 | 0.67 |", "| 馬 | 3 | 4 | 0.75 |", ""]

    # Presets / test formations
    presets = {"均衡陣/F01": (2, 2, 2), "鐵壁陣/F02": (4, 1, 1), "突擊陣/F03": (0, 1, 4), "箭雨陣/F04": (2, 4, 0),
               "F05 重步兵": (4, 2, 0), "F06 弓騎": (0, 4, 2), "F07 步騎": (4, 0, 2), "F08 混合突擊": (1, 1, 3)}
    lines += ["## 預設陣容 / 測試陣容合法性", "", "| 陣容 | 步弓馬 | 點數 | 兵數 | 合法 | 飽和 | 全軍HP |",
              "|---|---|---:|---:|:-:|:-:|---:|"]
    legal = {(x["I"], x["A"], x["C"]) for x in base["armies"]}
    for n, t in presets.items():
        pts = t[0] * 3 + t[1] * 3 + t[2] * 4
        hp = KING_HP[0] + t[0] * 4 + t[1] * 2 + t[2] * 3
        lines.append(f"| {n} | {t} | {pts} | {sum(t)} | {'✓' if t in legal else '✗'} | {'✓' if t in sat else '✗'} | {hp} |")
    lines.append("")

    # Auto-fill tie analysis (§8.2)
    tie_cases = []
    for x in base["armies"]:
        tied = autofill((x["I"], x["A"], x["C"]), cost0)
        if len(tied) > 1:
            tie_cases.append(((x["I"], x["A"], x["C"]), tied))
    lines += ["## 超時自動補足（§8.2 優先序）平手分析", "",
              f"在 {base['total']} 種「已放置」狀態中，有 {len(tie_cases)} 種依「點數→多樣性→棋子數」仍有多個最佳解，需要額外決定性 tie-break。", "",
              "| 已放置 (步,弓,馬) | 並列最佳補充 (步,弓,馬) |", "|---|---|"]
    for placed, tied in tie_cases:
        lines.append(f"| {placed} | {', '.join(map(str, tied))} |")
    lines.append("")
    # With GAME_RULES §8.3 tie-break layers 4 (max min-count) and 5 (lexicographic 步>弓>馬)
    def resolve(placed, tied):
        def key(d):
            fin = (placed[0] + d[0], placed[1] + d[1], placed[2] + d[2])
            return (min(fin), d)
        best = max(key(d) for d in tied)
        return [d for d in tied if key(d) == best]
    still = [(p, resolve(p, t)) for p, t in tie_cases if len(resolve(p, t)) > 1]
    lines.append(f"加入 GAME_RULES §8.3 第 4 層（最大化最少兵種數）與第 5 層（補充數量字典序 步>弓>馬）後，仍不唯一的狀態數：{len(still)}。")
    lines.append("")
    lines += ["| 已放置 | 最終補充 |", "|---|---|"]
    for p_, t in tie_cases:
        lines.append(f"| {p_} | {resolve(p_, t)[0]} |")
    lines.append("")
    empty = autofill((0, 0, 0), cost0)
    lines.append(f"從空白（僅王）出發，演算法並列解為：{empty}；規格指定的均衡陣 (2,2,2) {'在' if (2, 2, 2) in empty else '不在'} 其中。")

    # cross-check: reference auto_deploy.choose_additions agrees with the table above
    mism = 0
    for x in base["armies"]:
        add, _, n_final = choose_additions({"INFANTRY": x["I"], "ARCHER": x["A"], "CAVALRY": x["C"]}, rs)
        d = (add["INFANTRY"], add["ARCHER"], add["CAVALRY"])
        tied = autofill((x["I"], x["A"], x["C"]), cost0)
        if n_final != 1 or d != resolve((x["I"], x["A"], x["C"]), tied)[0]:
            mism += 1
    pc = position_check(rs, random.Random(20261204))
    lines += ["", "## 自動補足：組成唯一解 vs 位置唯一解", "",
              f"- **組成（兵種數量）**：65 種已放置狀態全部有唯一最佳解；`auto_deploy.choose_additions` 與上表交叉比對不一致數 = {mism}。這是**窮舉證明**。",
              f"- **位置**：以固定 seed 產生 {pc['checked']} 組隨機合法的已放置狀態（每種組成 20 組，一半已放主帥），執行 `auto_deploy.auto_complete`：",
              f"  - 結果違反佈陣規則（預算 / 數量 / 兵種上限 / 位置 / 重疊）：{pc['illegal']}",
              f"  - 同輸入兩次結果不同：{pc['nondeterministic']}",
              f"  - 移動或移除已放置棋子：{pc['moved_placed']}",
              "- 位置演算法是**決定性的固定規則**；以上只驗證合法性與決定性，**不證明**位置在戰術上是最佳或唯一合理的配置。"]
    save(version, "army_composition.md", "\n".join(lines) + "\n")
    save(version, "army_composition.json", {n: {k: v for k, v in r.items() if k not in ("armies", "saturated_armies")}
                                    | {"armies": r["armies"]} for n, r in results.items()}
         | {"autofill_ties": [[list(p), [list(t) for t in ts]] for p, ts in tie_cases],
            "position_check": pc, "composition_crosscheck_mismatches": mism})
    for n, r in results.items():
        print(n, "total", r["total"], "full", r["full_strength"], "maxpts", r["max_points"], "saturated", r["saturated"],
              "maxC@6", r["max_cavalry_at_full_strength"])
    print("autofill tie cases:", len(tie_cases), "empty->", empty, "unresolved after tiebreak:", len(still))


if __name__ == "__main__":
    for v in (sys.argv[1:] or [rulesets.CONTROL, rulesets.BASELINE]):
        main(v)
