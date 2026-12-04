"""14.7 Deck Probability — exact hypergeometric + seeded Monte Carlo of the hand cycle.

Run: python3 scripts/analysis/deck_probability.py
Output: scripts/analysis/output/deck_probability.md / .json
"""
import random
from collections import Counter
from math import comb
from statistics import mean

from common import save

SEED = 20261204
DECK = {"ASSAULT": 6, "HEAVY_STRIKE": 2, "PINCER": 2, "MOBILIZE": 4, "MARCH": 3, "GALLOP": 3,
        "REPOSITION": 2, "ARROW_VOLLEY": 3, "CAVALRY_CHARGE": 2, "FORTIFY": 3}
N = sum(DECK.values())
ZH = {"ASSAULT": "破軍", "HEAVY_STRIKE": "重擊", "PINCER": "夾擊", "MOBILIZE": "調兵", "MARCH": "行軍", "GALLOP": "疾行",
      "REPOSITION": "轉陣", "ARROW_VOLLEY": "萬箭齊發", "CAVALRY_CHARGE": "鐵騎衝鋒", "FORTIFY": "堅守陣地"}

GROUPS = {
    "調兵": ["MOBILIZE"],
    "疾行": ["GALLOP"],
    "轉陣": ["REPOSITION"],
    "重擊": ["HEAVY_STRIKE"],
    "破軍": ["ASSAULT"],
    "騎兵長距移動（嚴格：調兵/疾行/鐵騎衝鋒）": ["MOBILIZE", "GALLOP", "CAVALRY_CHARGE"],
    "騎兵長距移動（含通用效果：+行軍/轉陣）": ["MOBILIZE", "GALLOP", "CAVALRY_CHARGE", "MARCH", "REPOSITION"],
    "任一加傷卡（破軍/重擊）": ["ASSAULT", "HEAVY_STRIKE"],
}

FORMATIONS = {"F01 均衡": (2, 2, 2), "F02 鐵壁": (4, 1, 1), "F03 騎兵": (0, 1, 4), "F04 箭雨": (2, 4, 0),
              "F05 重步兵": (4, 2, 0), "F06 弓騎": (0, 4, 2), "F07 步騎": (4, 0, 2), "F08 混合突擊": (1, 1, 3)}


def useful(card, f):
    i, a, c = f
    return {"ASSAULT": True, "HEAVY_STRIKE": True, "PINCER": False, "MOBILIZE": c > 0, "MARCH": i >= 2 or c > 0,
            "GALLOP": c > 0, "REPOSITION": a > 0 or c > 0, "ARROW_VOLLEY": False, "CAVALRY_CHARGE": c > 0,
            "FORTIFY": True}[card]


def p_at_least_one(k, n):
    return 1 - comb(N - k, n) / comb(N, n)


def dist_count(k, n):
    return {j: comb(k, j) * comb(N - k, n - j) / comb(N, n) for j in range(0, min(k, n) + 1)}


def simulate(policy, formation, first, turns, trials, rng, play_bias=None):
    """Hand cycle: start 4; each own turn draw 2 (reshuffle discard when deck empty);
    play cards; end of turn discard oldest down to 6.
    policy 'hoard': never play. 'spend': play up to AP (1 on first player's turn 1, else 2)
    *useful* cards (random among useful; 重擊 costs 2)."""
    stats = {"turn_has": [Counter() for _ in range(turns)], "dead_turn": [0] * turns,
             "forced_discards": 0, "reshuffles": 0}
    pool = [c for c, n in DECK.items() for _ in range(n)]
    for _ in range(trials):
        deck = pool[:]
        rng.shuffle(deck)
        discard = []
        hand = []  # list of (seq, card) — seq gives "earliest obtained"
        seq = 0

        def draw(k):
            nonlocal deck, discard, seq
            for _ in range(k):
                if not deck:
                    deck = discard
                    discard = []
                    rng.shuffle(deck)
                    stats["reshuffles"] += 1
                if not deck:
                    return
                hand.append((seq, deck.pop()))
                seq += 1

        draw(4)
        for t in range(turns):
            draw(2)
            cards = {c for _, c in hand}
            for g, members in GROUPS.items():
                if cards & set(members):
                    stats["turn_has"][t][g] += 1
            if not any(useful(c, formation) for c in cards):
                stats["dead_turn"][t] += 1
            if policy == "spend":
                ap = 1 if (first and t == 0) else 2
                while ap > 0:
                    cand = [h for h in hand if useful(h[1], formation) and (2 if h[1] == "HEAVY_STRIKE" else 1) <= ap]
                    if not cand:
                        break
                    h = rng.choice(cand)
                    hand.remove(h)
                    discard.append(h[1])
                    ap -= 2 if h[1] == "HEAVY_STRIKE" else 1
            hand.sort()
            while len(hand) > 6:
                discard.append(hand.pop(0)[1])
                stats["forced_discards"] += 1
    return stats


def main():
    rng = random.Random(SEED)
    L = ["# Deck Probability (generated)", "", f"牌組 {N} 張：" + "、".join(f"{ZH[c]}×{n}" for c, n in DECK.items()), "",
         f"Seed: {SEED}", ""]
    out = {"seed": SEED, "exact": {}, "mc": {}}

    L += ["## 1. 精確機率（超幾何）：見過 n 張時至少 1 張", "",
          "n=4 初始手牌；n=6 己方第 1 回合抽牌後；之後每回合 +2（不計重洗）。", "",
          "| 卡群 (張數) | n=4 | n=6 | n=8 | n=10 | n=12 | n=16 | n=20 |", "|---|---:|---:|---:|---:|---:|---:|---:|"]
    for g, members in GROUPS.items():
        k = sum(DECK[m] for m in members)
        vals = [p_at_least_one(k, n) for n in (4, 6, 8, 10, 12, 16, 20)]
        out["exact"][g] = dict(k=k, vals=vals)
        L.append(f"| {g} ({k}) | " + " | ".join(f"{v:.1%}" for v in vals) + " |")
    L.append("")

    L += ["## 2. 初始 4 張手牌：各卡數量分布", "", "| 卡牌 (張數) | 0 張 | 1 張 | 2 張 | ≥3 張 |", "|---|---:|---:|---:|---:|"]
    for c, k in DECK.items():
        d = dist_count(k, 4)
        L.append(f"| {ZH[c]} ({k}) | {d.get(0, 0):.1%} | {d.get(1, 0):.1%} | {d.get(2, 0):.1%} | {sum(v for j, v in d.items() if j >= 3):.1%} |")
    L.append("")
    # Expected number of distinct card types in opening 4 / 6
    for n in (4, 6):
        exp_types = sum(1 - comb(N - k, n) / comb(N, n) for k in DECK.values())
        L.append(f"- 前 {n} 張期望出現的卡牌種類數：{exp_types:.2f} / 10")
    L.append("")

    p_none_strict6 = 1 - p_at_least_one(9, 6)
    p_none_loose6 = 1 - p_at_least_one(14, 6)
    p_gallop_t1 = p_at_least_one(3, 6)
    p_gallop_heavy = None
    # P(>=1 GALLOP in first 6 and >=1 HEAVY in first 8) by inclusion-exclusion over 8-card prefix (exact enumeration)
    # exact: count over draws using multivariate hypergeometric on (G, H, other) for 6 then 2 more
    from itertools import product as P
    tot = 0.0
    G, Hh, O = 3, 2, N - 5
    for g6, h6 in P(range(4), range(3)):
        o6 = 6 - g6 - h6
        if o6 < 0 or o6 > O:
            continue
        p6 = comb(G, g6) * comb(Hh, h6) * comb(O, o6) / comb(N, 6)
        if g6 == 0:
            continue
        if h6 > 0:
            tot += p6
            continue
        # need >=1 heavy in next 2 from remaining 24
        rem = N - 6
        rem_h = Hh - h6
        tot += p6 * (1 - comb(rem - rem_h, 2) / comb(rem, 2))
    p_gallop_heavy = tot
    out["cavalry"] = dict(p_no_long_move_strict_6=p_none_strict6, p_no_long_move_loose_6=p_none_loose6,
                          p_gallop_in_6=p_gallop_t1, p_gallop6_and_heavy8=p_gallop_heavy)
    L += ["## 3. 騎兵陣容", "",
          f"- 己方第 1 回合（6 張）**完全沒有**可讓騎兵移動 >1 格的卡：嚴格（調兵/疾行/衝鋒 9 張）{p_none_strict6:.1%}；含通用效果（14 張）{p_none_loose6:.1%}。",
          f"- 第 1 回合手上有疾行（騎兵一步 4 格，從 y=1 直達 y=5）：{p_gallop_t1:.1%}。",
          f"- 「第 1 回合有疾行」且「己方第 2 回合前（8 張內）有重擊」：{p_gallop_heavy:.1%} → 這是 HP3 主帥在 T3 被擊殺（對手完全不應對時）所需的卡牌條件。", ""]

    L += ["## 4. 弓兵陣容：長期抽不到轉陣（2 張）", "", "| 己方回合 k（已抽完） | 見過張數 | 仍未見過轉陣 |", "|---:|---:|---:|"]
    for k in (1, 2, 3, 4, 5, 6, 8, 10, 12):
        n = 4 + 2 * k
        L.append(f"| {k} | {n} | {1 - p_at_least_one(2, n):.1%} |")
    L.append("")

    # Monte Carlo
    TR = 20000
    TURNS = 15
    L += [f"## 5. Monte Carlo：手牌循環（{TR:,} 局 × {TURNS} 個己方回合，後手視角）", "",
          "- hoard：從不出牌（每回合結束棄掉最早取得的牌至 6 張）。", "- spend：每回合把 AP 全部用在『對此陣容有收益』的卡上（隨機挑選）。", ""]
    for policy in ("hoard", "spend"):
        L += [f"### 策略 {policy}", "", "| 陣容 | 無有效手牌回合比例 | 回合 1/3/6/10 手上有轉陣 | 回合 1/3/6/10 手上有騎兵長距移動(含通用) | 每局強制棄牌 | 每局重洗次數 |",
              "|---|---:|---|---|---:|---:|"]
        for fn, f in FORMATIONS.items():
            s = simulate(policy, f, False, TURNS, TR if fn in ("F01 均衡", "F04 箭雨", "F03 騎兵") else 4000, rng)
            trials = TR if fn in ("F01 均衡", "F04 箭雨", "F03 騎兵") else 4000
            dead = sum(s["dead_turn"]) / (trials * TURNS)
            rep = "/".join(f"{s['turn_has'][t]['轉陣'] / trials:.0%}" for t in (0, 2, 5, 9))
            cav = "/".join(f"{s['turn_has'][t]['騎兵長距移動（含通用效果：+行軍/轉陣）'] / trials:.0%}" for t in (0, 2, 5, 9))
            out["mc"][f"{policy}|{fn}"] = dict(trials=trials, dead_turn_rate=dead,
                                                forced_discards=s["forced_discards"] / trials, reshuffles=s["reshuffles"] / trials)
            L.append(f"| {fn} | {dead:.2%} | {rep} | {cav} | {s['forced_discards'] / trials:.1f} | {s['reshuffles'] / trials:.2f} |")
        L.append("")
    L.append("『無有效手牌』定義：手上沒有任何一張對此陣容有正收益的卡（夾擊、萬箭齊發視為無收益，見 card_efficiency.md）。玩家仍可使用基礎指令。")
    save("deck_probability.md", "\n".join(L) + "\n")
    save("deck_probability.json", out)
    print("\n".join(L))


if __name__ == "__main__":
    main()
