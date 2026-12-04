"""14.3 Archer Parity Analysis.

Run: python3 scripts/analysis/archer_parity.py
Output: scripts/analysis/output/archer_parity.md / .json
"""
import random
from math import comb
from statistics import mean

import rulesets
from common import CELLS, DIAG, DIRS8, W, header, manhattan, save, step_moves, turns_reach

SEED = 20261204


def parity(c):
    return (c[0] + c[1]) % 2


def main():
    rng = random.Random(SEED)
    r11, r12 = rulesets.get(rulesets.CONTROL)["deck"]["REPOSITION"], rulesets.get(rulesets.BASELINE)["deck"]["REPOSITION"]
    L = header("Archer Parity Analysis", f"v1.1-original（轉陣 {r11} 張）vs v1.2-baseline（轉陣 {r12} 張）；移動規則兩版相同",
               [f"Seed {SEED}", "見過張數 = 初始 4 + 每己方回合抽 2，不計重洗與戰術轉換的額外抽牌"])
    out = {"seed": SEED}

    # 1. Diagonal-only reach equals same-parity cells
    ok = True
    for c in CELLS:
        reach = set(turns_reach(c, "archer").keys())
        same = {d for d in CELLS if parity(d) == parity(c)}
        ok &= reach == same
    even = sum(1 for c in CELLS if parity(c) == 0)
    odd = len(CELLS) - even
    out["diagonal_reach_equals_parity_class"] = ok
    L += ["## 1. 斜向移動只能抵達同色格", "",
          f"- 驗證 49 個起點：斜向可達集合 == 同奇偶格集合：**{ok}**",
          f"- 偶色格 (x+y 偶) {even} 格；奇色格 {odd} 格。", ""]

    # 2. Base reachability per base column
    L += ["## 2. 敵方本陣（y=6）可達性", "",
          "| 本陣 x | 本陣色 | 可抵達的弓兵起點色 | 備註 |", "|---:|---|---|---|"]
    for bx in range(W):
        p = parity((bx, 6))
        L.append(f"| {bx} | {'偶' if p == 0 else '奇'} | {'偶' if p == 0 else '奇'} | {'系統預設本陣（中央）' if bx == 3 else ''} |")
    own_cells = [(x, y) for y in (0, 1) for x in range(W)]
    L += ["", f"- 己方佈陣區 14 格中偶色 {sum(1 for c in own_cells if parity(c) == 0)} 格、奇色 {sum(1 for c in own_cells if parity(c) == 1)} 格，故佈陣時兩種顏色都可選。",
          "- 但敵方本陣位置在亮陣前不可知，因此佈陣時無法保證弓兵與敵方本陣同色。",
          "- 敵方本陣在最後一排 7 格中：偶色 4 格 (x=0,2,4,6)、奇色 3 格 (x=1,3,5)。", ""]
    # probability a given archer can capture the base (uniform base column, uniform archer colour)
    p_uniform = mean((1 if parity((bx, 6)) == pc else 0) for bx in range(W) for pc in (0, 1))
    out["p_single_archer_can_reach_base_uniform"] = p_uniform
    L.append(f"- 若敵方本陣 x 均勻分布、弓兵顏色各半：單一弓兵能（不靠轉陣）踏上敵方本陣的機率 = {p_uniform:.1%}。")
    for n in (1, 2, 3, 4):
        # independent colours: at least one archer same colour as base
        p = mean(1 - (1 - (1 if parity((bx, 6)) == 0 else 0) * 0.5 - (1 if parity((bx, 6)) == 1 else 0) * 0.5) ** n for bx in range(W))
        L.append(f"  - {n} 枚弓兵、顏色各自隨機：至少一枚能抵達的機率 = {p:.1%}（玩家可刻意雙色佈陣以達 100%）")
    L.append("")

    # 3. Attack coverage — both colours are targetable
    L += ["## 3. 攻擊範圍（Manhattan 2~3）跨越兩種顏色", ""]
    c = (3, 3)
    tgt = [d for d in CELLS if 2 <= manhattan(c, d) <= 3]
    L.append(f"- 中央 (3,3)：可攻擊 {len(tgt)} 格；同色 {sum(1 for d in tgt if parity(d) == parity(c))}（距離 2）、異色 {sum(1 for d in tgt if parity(d) != parity(c))}（距離 3）。")
    cov = {d: sum(1 for t in CELLS if 2 <= manhattan(d, t) <= 3) for d in CELLS}
    L.append(f"- 全盤平均可攻擊格數 {mean(cov.values()):.2f}；角落 (0,0) {cov[(0, 0)]}。")
    L.append("- 結論：奇偶限制只影響**走位與攻陷本陣**，不影響攻擊目標的顏色。")
    L.append("")

    # 4. Getting stuck: archers in random legal deployments with 0 diagonal moves
    trials = 20000
    stuck, total, stuck_corner = 0, 0, 0
    for _ in range(trials):
        own = [(x, y) for y in (0, 1) for x in range(W)]
        king = (rng.randrange(W), 0)
        rest = [c for c in own if c != king]
        pieces = rng.sample(rest, 6)
        n_arch = rng.randint(1, 4)
        archers = pieces[:n_arch]
        occ = frozenset(pieces + [king])
        for a in archers:
            total += 1
            moves = step_moves(a, DIAG, occ)
            if not moves:
                stuck += 1
                if a in ((0, 0), (6, 0)):
                    stuck_corner += 1
    out["stuck_rate_full_army_random"] = stuck / total
    L += ["## 4. 弓兵被己方陣型卡住", "",
          f"- 隨機合法滿編佈陣（王+6 兵，全部放在 14 格佈陣區），{trials:,} 次：弓兵開局 **0 個合法斜向移動** 的比例 = {stuck / total:.1%}"
          f"（其中位於底角 {stuck_corner / max(stuck, 1):.0%}）。",
          ]
    stuck8, total8 = 0, 0
    rng2 = random.Random(SEED + 1)
    for _ in range(trials):
        own = [(x, y) for y in (0, 1) for x in range(W)]
        king = (rng2.randrange(W), 0)
        pieces = rng2.sample([c for c in own if c != king], 6)
        occ = frozenset(pieces + [king])
        a = pieces[0]
        total8 += 1
        stuck8 += not step_moves(a, DIRS8, occ)
    L.append(f"- 同條件若允許八方向（轉陣），0 個合法移動的比例 = {stuck8 / total8:.1%}。")
    out["stuck_rate_8dir"] = stuck8 / total8
    L.append("- 斜向移動格數：角落 1、邊 2、內部 4（見 movement_reachability.md）。")
    L.append("")

    # 5. Reposition availability
    L += ["## 5. 轉陣卡取得機率（曾經抽到過，非目前持有）", "",
          "見過 n 張牌（初始 4 + 每回合 2，不計棄牌重洗）時，至少見過 1 張轉陣的機率：", "",
          f"| 己方第 k 回合開始後（先手已抽） | 見過張數 | v1.1-original 轉陣 {r11} 張 | v1.2-baseline 轉陣 {r12} 張 |", "|---:|---:|---:|---:|"]
    out["reposition"] = {}
    for k in range(1, 14):
        n = min(4 + 2 * k, 30)
        p2 = 1 - comb(30 - r11, n) / comb(30, n)
        p3 = 1 - comb(30 - r12, n) / comb(30, n)
        out["reposition"][k] = [n, p2, p3]
        L.append(f"| {k} | {n} | {p2:.1%} | {p3:.1%} |")
    L.append("")
    L.append("注意：轉陣一次只讓弓兵換色一次（八方向一格中的十字一格會換色）。若需要回到原色仍要再一張轉陣，或斜向抵達同色格。")
    save("comparison", "archer_parity.md", "\n".join(L) + "\n")
    save("comparison", "archer_parity.json", out)
    print("\n".join(L))


if __name__ == "__main__":
    main()
