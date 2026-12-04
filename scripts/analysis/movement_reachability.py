"""14.2 Movement Reachability on the 7x7 board.

Run: python3 scripts/analysis/movement_reachability.py
Output: scripts/analysis/output/movement_reachability.md / .json

Measures, per movement profile and start cell:
  * legal destinations on an empty board (1 move)
  * cells reachable within 1/2/3 own turns (one move per unit per turn)
  * min own turns from own deployment rows to any enemy base cell (y=6)
  * edge/corner/centre mobility
  * mobility with random blockers (seeded) and cavalry vs. infantry ZOC
"""
import random
from statistics import mean

from common import CELLS, H, W, PROFILES, header, save, turns_reach, zoc_cells

SEED = 20261204
UNIT_PROFILES = [
    ("v1.1/v1.2 王（八方向 1）", "king"),
    ("v1.1/v1.2 步（十字 1）", "infantry"),
    ("v1.1/v1.2 弓（斜向 1）", "archer"),
    ("v1.1/v1.2 弓 + 每回合轉陣", "archer_reposition"),
    ("v1.1/v1.2 馬 無卡（1 格）", "cavalry_basic"),
    ("v1.1/v1.2 馬 每回合 Normal Move（直線 3）", "cavalry_normal"),
    ("v1.1/v1.2 馬 每回合疾行（直線 4）", "cavalry_gallop"),
    ("v1.0 王/步/弓/馬基礎（十字 1）", "v10_basic"),
    ("v1.0 馬 卡牌移動（≤3、可轉彎）", "v10_cavalry_card"),
]


def region(c):
    x, y = c
    edge_x = x in (0, W - 1)
    edge_y = y in (0, H - 1)
    if edge_x and edge_y:
        return "corner"
    if edge_x or edge_y:
        return "edge"
    return "inner"


def empty_board_stats(profile):
    one = {c: len(PROFILES[profile](c)) for c in CELLS}
    reach = {k: [] for k in (1, 2, 3)}
    for c in CELLS:
        d = turns_reach(c, profile)
        for k in (1, 2, 3):
            reach[k].append(sum(1 for v in d.values() if 1 <= v <= k) / (W * H - 1))
    by_region = {}
    for r in ("corner", "edge", "inner"):
        by_region[r] = mean(v for c, v in one.items() if region(c) == r)
    total_reach = mean(len(turns_reach(c, profile)) - 1 for c in CELLS)
    return dict(avg_moves=mean(one.values()), min_moves=min(one.values()), max_moves=max(one.values()),
                cov1=mean(reach[1]), cov2=mean(reach[2]), cov3=mean(reach[3]),
                region=by_region, unlimited_reach=total_reach)


def base_turns(profile, occ=frozenset(), zoc=frozenset()):
    """For every start in own rows y in {0,1} and every enemy base cell (x,6):
    min own turns. Returns (best, mean over all start/base pairs, unreachable pairs)."""
    vals, unreachable = [], 0
    for sx in range(W):
        for sy in (0, 1):
            if (sx, sy) in occ:
                continue
            d = turns_reach((sx, sy), profile, occ, zoc)
            for bx in range(W):
                if (bx, 6) in d:
                    vals.append(d[(bx, 6)])
                else:
                    unreachable += 1
    return (min(vals) if vals else None, mean(vals) if vals else None, unreachable, len(vals) + unreachable)


def front_row_to_base(profile):
    """From front row (x,1) to base (bx,6): matrix of min own turns."""
    rows = []
    for sx in range(W):
        d = turns_reach((sx, 1), profile)
        rows.append([d.get((bx, 6)) for bx in range(W)])
    return rows


def blocked_mobility(profile, density, trials, rng):
    """Random blockers (any piece) at given density; mean legal 1-move destinations
    and mean 3-turn reach of a unit at a random free cell."""
    one, three = [], []
    for _ in range(trials):
        occ = set(rng.sample(CELLS, int(round(density * len(CELLS)))))
        free = [c for c in CELLS if c not in occ]
        s = rng.choice(free)
        occ_f = frozenset(occ)
        one.append(len(PROFILES[profile](s, occ_f)))
        d = turns_reach(s, profile, occ_f)
        three.append(sum(1 for v in d.values() if 1 <= v <= 3))
    return mean(one), mean(three)


def cavalry_vs_zoc(rng, trials=2000):
    """Enemy has k infantry placed at random in its deployment rows (y=5,6),
    king on a random back-row cell. Cavalry starts at random front-row cell (x,1).
    Compare min own turns to reach the cell in front of the king's base
    (base itself is occupied by the king) with ZOC on vs off."""
    res = {}
    for k in (0, 1, 2, 4):
        on, off, blocked_on, blocked_off = [], [], 0, 0
        for _ in range(trials):
            kx = rng.randrange(W)
            base = (kx, 6)
            deploy = [(x, y) for y in (5, 6) for x in range(W) if (x, y) != base]
            inf = rng.sample(deploy, k)
            occ = frozenset(inf + [base])
            z = frozenset(zoc_cells(inf))
            start = (rng.randrange(W), 1)
            # target: any cell orthogonally adjacent to the base (cavalry attack cells)
            targets = [(kx + dx, 6 + dy) for dx, dy in ((1, 0), (-1, 0), (0, -1))
                       if 0 <= kx + dx < W and (kx + dx, 6 + dy) not in occ]
            if not targets:
                continue
            d_on = turns_reach(start, "cavalry_normal", occ, z)
            d_off = turns_reach(start, "cavalry_normal", occ, frozenset())
            t_on = [d_on[t] for t in targets if t in d_on]
            t_off = [d_off[t] for t in targets if t in d_off]
            if t_off:
                off.append(min(t_off))
            else:
                blocked_off += 1
            if t_on:
                on.append(min(t_on))
            else:
                blocked_on += 1
        res[k] = dict(zoc_on=mean(on), zoc_off=mean(off), unreachable_on=blocked_on, unreachable_off=blocked_off)
    return res


def main():
    rng = random.Random(SEED)
    out = {"seed": SEED, "profiles": {}}
    L = header("Movement Reachability", "v1.0-original vs v1.1-original / v1.2-baseline（v1.1 與 v1.2 移動規則相同）",
               [f"Seed {SEED}", "一次移動 = 一個己方回合（每枚棋子每回合最多移動 1 次）",
                "v1.0-original：王/步/弓/馬基礎移動皆十字 1；馬卡牌移動 ≤3 且可轉彎（Phase 0.1 Q12 提供的原始規則）"])
    L += ["## 空棋盤", "",
         "| 兵種/模式 | 平均合法移動格 | 最少 | 最多 | 角落 | 邊 | 內部 | 1回合覆蓋 | 2回合覆蓋 | 3回合覆蓋 | 無限回合可達格 |",
         "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|"]
    for label, p in UNIT_PROFILES:
        s = empty_board_stats(p)
        out["profiles"][p] = s
        L.append(f"| {label} | {s['avg_moves']:.2f} | {s['min_moves']} | {s['max_moves']} | {s['region']['corner']:.2f} | "
                 f"{s['region']['edge']:.2f} | {s['region']['inner']:.2f} | {s['cov1']:.1%} | {s['cov2']:.1%} | {s['cov3']:.1%} | {s['unlimited_reach']:.1f} |")
    L.append("")
    L.append("覆蓋率 = 可達格 / 48（扣除起點）；平均值取 49 個起點。")
    L.append("")

    L += ["## 從己方佈陣區 (y=0,1) 到敵方本陣列 (y=6) 的最短己方回合數（空棋盤）", "",
          "| 兵種/模式 | 最佳 | 平均（14 起點 × 7 本陣位置） | 永遠無法抵達的配對 |", "|---|---:|---:|---:|"]
    for label, p in UNIT_PROFILES:
        b, m, u, n = base_turns(p)
        out["profiles"][p]["base"] = dict(best=b, mean=m, unreachable=u, pairs=n)
        L.append(f"| {label} | {b} | {m:.2f} | {u}/{n} |")
    L.append("")

    for label, p in [("馬 Normal Move 每回合", "cavalry_normal"), ("馬 疾行每回合", "cavalry_gallop"), ("弓 斜向", "archer")]:
        M = front_row_to_base(p)
        L += [f"### 前排 (x,1) → 本陣 (bx,6)：{label}", "", "| 起點x \\ 本陣x | " + " | ".join(map(str, range(W))) + " |",
              "|---|" + "---:|" * W]
        for sx, row in enumerate(M):
            L.append(f"| {sx} | " + " | ".join("∞" if v is None else str(v) for v in row) + " |")
        L.append("")

    L += ["## 加入棋子阻擋後（隨機阻擋物，2,000 次）", "",
          "| 兵種/模式 | 密度 | 平均合法移動格 | 3 回合內可達格 |", "|---|---:|---:|---:|"]
    out["blocked"] = {}
    for label, p in UNIT_PROFILES[:7]:
        for dens in (0.15, 0.30):
            a, b = blocked_mobility(p, dens, 2000, rng)
            out["blocked"][f"{p}@{dens}"] = [a, b]
            L.append(f"| {label} | {dens:.0%} | {a:.2f} | {b:.1f} |")
    L.append("")

    z = cavalry_vs_zoc(rng)
    out["cavalry_zoc"] = z
    L += ["## 騎兵 vs 步兵阻擊（騎兵每回合 Normal Move，敵步兵隨機佈於敵方兩排，2,000 次/列）", "",
          "目標 = 抵達可攻擊敵王（王站在本陣）的相鄰格。靜態防守（敵方不移動）。", "",
          "| 敵步兵數 | ZOC 關閉 平均回合 | ZOC 開啟 平均回合 | 無法抵達（ZOC 關/開） |", "|---:|---:|---:|---:|"]
    for k, v in z.items():
        L.append(f"| {k} | {v['zoc_off']:.2f} | {v['zoc_on']:.2f} | {v['unreachable_off']}/{v['unreachable_on']} |")
    L.append("")
    save("comparison", "movement_reachability.md", "\n".join(L) + "\n")
    save("comparison", "movement_reachability.json", out)
    print("\n".join(L))


if __name__ == "__main__":
    main()
