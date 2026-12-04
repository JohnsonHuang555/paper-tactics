"""14.7 Deck Probability — exact hypergeometric + seeded Monte Carlo of the hand cycle.

Run: python3 scripts/analysis/deck_probability.py [version ...]
Output: scripts/analysis/output/<version>/deck_probability.{md,json}

Three utility notions (Phase 0.1 §10):
  A. composition_based_card_utility — does the card have *potential* value for an
     army of this composition? No board, no deaths, no range, no targets.
  B. ap_aware_card_utility — A + the card's AP cost fits the AP left.
  C. board-aware legal utility — needs the Phase 1 engine. NOT computed here.

"Ever drawn" and "currently in hand" are measured; "actually legal to play" is not.
"""
import random
import sys
from collections import Counter
from math import comb
from statistics import mean

import rulesets
from common import header, save
from rulesets import CARD_IDS, ZH

SEED = 20261204
TURNS = 15
TRIALS = 3000

FORMATIONS = {"F01 均衡": (2, 2, 2), "F02 鐵壁": (4, 1, 1), "F03 騎兵": (0, 1, 4), "F04 箭雨": (2, 4, 0),
              "F05 重步兵": (4, 2, 0), "F06 弓騎": (0, 4, 2), "F07 步騎": (4, 0, 2), "F08 混合突擊": (1, 1, 3)}
CONVERTIBLE = ("ARROW_VOLLEY", "CAVALRY_CHARGE")
DAMAGE_CARDS = ("ASSAULT", "HEAVY_STRIKE")
# static value ranking used only by the Utility-based discard policy (higher = keep)
KEEP_RANK = {"ASSAULT": 9, "HEAVY_STRIKE": 8, "CAVALRY_CHARGE": 7, "PINCER": 7, "ARROW_VOLLEY": 6, "GALLOP": 6,
             "REPOSITION": 6, "FORTIFY": 5, "MARCH": 4, "MOBILIZE": 4}

GROUPS = {
    "調兵": ["MOBILIZE"], "疾行": ["GALLOP"], "轉陣": ["REPOSITION"], "重擊": ["HEAVY_STRIKE"], "破軍": ["ASSAULT"],
    "騎兵長距移動（含通用效果）": ["MOBILIZE", "GALLOP", "CAVALRY_CHARGE", "MARCH", "REPOSITION"],
    "加傷卡（破軍/重擊）": ["ASSAULT", "HEAVY_STRIKE"],
}


def composition_based_card_utility(card, formation, rs):
    """A. Potential value given ONLY the initial army composition (i, a, c)."""
    i, a, c = formation
    ap = rs["card_ap"]
    return {
        "ASSAULT": True, "HEAVY_STRIKE": True, "FORTIFY": True,
        "PINCER": ap["PINCER"] < 2,                       # 2 AP = two basic attacks -> no value
        "MOBILIZE": c > 0, "GALLOP": c > 0,
        "MARCH": i >= 2 or c > 0,
        "REPOSITION": a > 0 or c > 0,
        "ARROW_VOLLEY": a >= 2 and ap["ARROW_VOLLEY"] < 2,
        "CAVALRY_CHARGE": c > 0,
    }[card]


def ap_aware_card_utility(card, formation, ap_left, rs):
    """B. A + affordable with the AP left."""
    return composition_based_card_utility(card, formation, rs) and rs["card_ap"][card] <= ap_left


class ConversionRejected(Exception):
    pass


def tactical_conversion(hand, deck, discard, source, used_this_turn, rng, next_seq, enabled=True):
    """Reference model of 戰術轉換 (GAME_RULES §6.4, v1.2-baseline).

    hand: list of (acquiredSeq, cardId); deck: list (top = end); discard: list.
    Returns (hand, deck, discard, drawn) as NEW lists, or raises ConversionRejected
    leaving the inputs untouched (illegal action changes nothing).
    Order: draw the replacement FIRST (reshuffling the discard pile if needed —
    the source is not in it yet, so it can never be redrawn), THEN move the source
    to the discard pile."""
    if not enabled:
        raise ConversionRejected("disabled")
    if used_this_turn:
        raise ConversionRejected("already used this turn")
    if source not in hand or source[1] not in CONVERTIBLE:
        raise ConversionRejected("source not a convertible card in hand")
    h, d, x = list(hand), list(deck), list(discard)
    h.remove(source)
    if not d:
        if not x:
            raise ConversionRejected("no card to draw")
        d, x = x, []
        rng.shuffle(d)
    card = d.pop()
    h.append((next_seq, card))
    x.append(source[1])
    return h, d, x, card


def p_seen(k, n, N=30):
    return 1 - comb(N - k, n) / comb(N, n)


def simulate(rs, formation, play, discard, conversion, rng, trials=TRIALS, turns=TURNS, first=True):
    """play: hoard|spend ; discard: oldest|utility ; conversion: off|once|unlimited."""
    pool = rulesets.deck_list(rs)
    st = Counter()
    seen_by_turn = {g: [0] * turns for g in ("REPOSITION", "GALLOP", "HEAVY_STRIKE")}
    held_by_turn = {g: [0] * turns for g in ("REPOSITION", "GALLOP", "HEAVY_STRIKE")}
    conv_src = Counter()
    for _ in range(trials):
        deck = pool[:]
        rng.shuffle(deck)
        disc, hand, seq = [], [], [0]
        ever = set()

        def draw_one():
            nonlocal deck, disc
            if not deck:
                if not disc:
                    return None
                deck, disc = disc, []
                rng.shuffle(deck)
                st["reshuffles"] += 1
            c = deck.pop()
            hand.append((seq[0], c))
            seq[0] += 1
            ever.add(c)
            st["drawn"] += 1
            return c

        for _ in range(rs["turn"]["initial_hand"]):
            draw_one()
        for t in range(turns):
            draw_n = rs["turn"]["first_turn_draw"] if (first and t == 0) else rs["turn"]["draw"]
            for _ in range(draw_n):
                draw_one()
            ap = rs["turn"]["first_turn_ap"] if (first and t == 0) else rs["turn"]["ap"]
            cards = [c for _, c in hand]
            st["turns"] += 1
            if not any(composition_based_card_utility(c, formation, rs) for c in cards):
                st["dead_comp"] += 1
            if not any(ap_aware_card_utility(c, formation, ap, rs) for c in cards):
                st["dead_ap"] += 1
            for g in seen_by_turn:
                seen_by_turn[g][t] += g in ever
                held_by_turn[g][t] += g in cards
            # Tactical Conversion: only cards with no composition value are converted
            if rs["tactical_conversion"]["enabled"] and conversion != "off":
                limit = 1 if conversion == "once" else 30
                used = 0
                while used < limit:
                    src = next((h for h in sorted(hand) if h[1] in CONVERTIBLE
                                and not composition_based_card_utility(h[1], formation, rs)), None)
                    if src is None:
                        break
                    try:
                        h2, d2, x2, got = tactical_conversion(hand, deck, disc, src, conversion == "once" and used > 0,
                                                              rng, seq[0])
                    except ConversionRejected:
                        st["conv_rejected"] += 1
                        break
                    if not deck:
                        st["reshuffles"] += 1
                    hand[:] = h2
                    deck, disc = d2, x2
                    seq[0] += 1
                    ever.add(got)
                    st["drawn"] += 1
                    used += 1
                    st["conversions"] += 1
                    conv_src[src[1]] += 1
                    st["conv_drew_damage"] += got in DAMAGE_CARDS
                st["conv_turns"] += used > 0
            if play == "spend":
                while ap > 0:
                    cand = [h for h in hand if ap_aware_card_utility(h[1], formation, ap, rs)]
                    if not cand:
                        break
                    h = rng.choice(cand)
                    hand.remove(h)
                    disc.append(h[1])
                    ap -= rs["card_ap"][h[1]]
                    st["played"] += 1
            hand.sort()
            while len(hand) > rs["turn"]["hand_limit"]:
                if discard == "oldest":
                    h = hand[0]
                else:
                    h = min(hand, key=lambda h: (composition_based_card_utility(h[1], formation, rs), KEEP_RANK[h[1]], h[0]))
                hand.remove(h)
                disc.append(h[1])
                st["forced_discards"] += 1
    n = trials
    return dict(
        dead_comp=st["dead_comp"] / st["turns"], dead_ap=st["dead_ap"] / st["turns"],
        conversions_per_game=st["conversions"] / n, conversion_turn_rate=st["conv_turns"] / st["turns"],
        conv_drew_damage=(st["conv_drew_damage"] / st["conversions"]) if st["conversions"] else None,
        conv_source={k: v / n for k, v in conv_src.items()}, conv_rejected=st["conv_rejected"],
        drawn_per_game=st["drawn"] / n, played_per_game=st["played"] / n,
        forced_discards_per_game=st["forced_discards"] / n, reshuffles_per_game=st["reshuffles"] / n,
        seen_by_turn={g: [v / n for v in vals] for g, vals in seen_by_turn.items()},
        held_by_turn={g: [v / n for v in vals] for g, vals in held_by_turn.items()},
    )


CONFIGS = [
    ("C1", "hoard", "oldest", "off"), ("C2", "hoard", "oldest", "once"),
    ("C3", "spend", "oldest", "off"), ("C4", "spend", "oldest", "once"),
    ("C5", "spend", "utility", "off"), ("C6", "spend", "utility", "once"),
    ("C7", "spend", "utility", "unlimited"),
]


def main(version):
    rs = rulesets.get(version)
    ctrl = rulesets.get(rulesets.CONTROL)
    rng = random.Random(SEED)
    out = dict(version=version, seed=SEED, trials=TRIALS, turns=TURNS, exact={}, mc={})
    L = header("Deck Probability & Hand Cycle", version, [
        f"Seed {SEED}；Monte Carlo 每格 {TRIALS:,} 局 × {TURNS} 個己方回合，**先手視角**（T1 為 1 AP、抽 {rs['turn']['first_turn_draw']}）",
        "A = composition_based_card_utility（只看初始兵種，不含位置、死亡、射程、目標）；B = ap_aware_card_utility（A + AP 足夠）；"
        "C = board-aware legal utility **需 Phase 1 Engine，本檔不計算**",
        "『曾經抽到』與『目前持有』可由本模型量測；『實際可合法使用』不可",
        "Oldest Discard 只代表超時或簡化策略；正式規則中正常棄牌由玩家自行選擇",
        "戰術轉換策略：只轉換對此陣容 A=否 的萬箭齊發 / 鐵騎衝鋒；unlimited 為壓力測試，不是候選規則"])
    L.append(f"牌組：" + "、".join(f"{ZH[c]}×{rs['deck'][c]}" for c in CARD_IDS) + f"（合計 {sum(rs['deck'].values())}）")
    L.append("")

    # ---- exact
    L += ["## 1. 曾經抽到（超幾何，精確，未計戰術轉換額外抽牌）", "",
          "n = 4 初始；6 = 己方第 1 回合抽牌後；第 k 回合 = 4 + 2k。", "",
          "| 卡群 (本版張數 / v1.1) | 初始 n=4 | T1 n=6 | 第2回合 n=8 | 第4回合 n=12 | 第6回合 n=16 | 第8回合 n=20 |",
          "|---|---:|---:|---:|---:|---:|---:|"]
    for g, members in GROUPS.items():
        k = sum(rs["deck"][m] for m in members)
        k0 = sum(ctrl["deck"][m] for m in members)
        vals = [p_seen(k, n) for n in (4, 6, 8, 12, 16, 20)]
        vals0 = [p_seen(k0, n) for n in (4, 6, 8, 12, 16, 20)]
        out["exact"][g] = dict(k=k, k_control=k0, vals=vals, vals_control=vals0)
        cells = [f"{v:.1%}" + (f"（{w:.1%}）" if k != k0 else "") for v, w in zip(vals, vals0)]
        L.append(f"| {g} ({k} / {k0}) | " + " | ".join(cells) + " |")
    L += ["", "括號內為 v1.1-original 牌組（僅在張數不同時顯示）。", ""]

    # ---- MC
    for cid, play, disc, conv in CONFIGS:
        if conv != "off" and not rs["tactical_conversion"]["enabled"]:
            continue
        L += [f"## 2.{cid} 手牌循環：play={play}、discard={disc}、conversion={conv}", "",
              "| 陣容 | 無有效手牌 A | 無有效手牌 B | 轉換/局 | 有轉換的回合 | 轉換抽到加傷卡 | 抽牌/局 | 出牌/局 | 強制棄牌/局 |",
              "|---|---:|---:|---:|---:|---:|---:|---:|---:|"]
        for fn, f in FORMATIONS.items():
            r = simulate(rs, f, play, disc, conv, rng)
            out["mc"][f"{cid}|{fn}"] = r
            cd = "—" if r["conv_drew_damage"] is None else f"{r['conv_drew_damage']:.0%}"
            L.append(f"| {fn} | {r['dead_comp']:.2%} | {r['dead_ap']:.2%} | {r['conversions_per_game']:.2f} | {r['conversion_turn_rate']:.1%} | "
                     f"{cd} | {r['drawn_per_game']:.1f} | {r['played_per_game']:.1f} | {r['forced_discards_per_game']:.1f} |")
        L.append("")

    # ---- seen vs held (C4 or C3)
    key = "C4" if rs["tactical_conversion"]["enabled"] else "C3"
    L += [f"## 3. 曾經抽到 vs 目前持有（{key}，F01 均衡 / F04 箭雨，回合開始抽牌後）", "",
          "| 陣容 | 卡 | 指標 | 第2回合 | 第4回合 | 第6回合 | 第8回合 |", "|---|---|---|---:|---:|---:|---:|"]
    for fn in ("F01 均衡", "F04 箭雨"):
        r = out["mc"][f"{key}|{fn}"]
        for g in ("REPOSITION", "GALLOP", "HEAVY_STRIKE"):
            for lab, src in (("曾經抽到", r["seen_by_turn"]), ("目前持有", r["held_by_turn"])):
                L.append(f"| {fn} | {ZH[g]} | {lab} | " + " | ".join(f"{src[g][t - 1]:.1%}" for t in (2, 4, 6, 8)) + " |")
    L.append("")

    # ---- conversion questions
    if rs["tactical_conversion"]["enabled"]:
        L += ["## 4. 戰術轉換影響（play=spend、discard=utility）", "",
              "| 陣容 | 轉換/局 once | 抽牌/局 off → once | 無有效手牌 A off → once | 轉換/局 unlimited（壓力測試） | 轉換來源（once） |",
              "|---|---:|---|---|---:|---|"]
        for fn in FORMATIONS:
            off, once, unl = out["mc"][f"C5|{fn}"], out["mc"][f"C6|{fn}"], out["mc"][f"C7|{fn}"]
            src = "、".join(f"{ZH[k]} {v:.2f}" for k, v in sorted(once["conv_source"].items())) or "—"
            L.append(f"| {fn} | {once['conversions_per_game']:.2f} | {off['drawn_per_game']:.1f} → {once['drawn_per_game']:.1f} | "
                     f"{off['dead_comp']:.2%} → {once['dead_comp']:.2%} | {unl['conversions_per_game']:.2f} | {src} |")
        base = out["mc"]["C6|F01 均衡"]["drawn_per_game"]
        extra = {fn: out["mc"][f"C6|{fn}"]["drawn_per_game"] - base for fn in FORMATIONS}
        worst = max(extra, key=extra.get)
        L += ["", f"- 相對 F01（兩種兵都有）的額外抽牌/局：" + "、".join(f"{fn} {v:+.1f}" for fn, v in extra.items()) + "。",
              f"- 最多的是 {worst}（{extra[worst]:+.1f} 張/局，{TURNS} 個己方回合）。轉換是 1 換 1：手牌數不增加，只是把一張對本陣容沒有價值的牌換成隨機一張。",
              "- 「刻意不配置某兵種以換取免費抽牌」的收益上限 = 每局多循環數張牌；代價是失去該兵種與其專屬卡。是否過強需 Phase 1 模擬勝率判斷（Experiment D）。", ""]
    save(version, "deck_probability.md", "\n".join(L) + "\n")
    save(version, "deck_probability.json", out)
    print(f"[{version}] done")


if __name__ == "__main__":
    for v in (sys.argv[1:] or [rulesets.CONTROL, rulesets.BASELINE]):
        main(v)
