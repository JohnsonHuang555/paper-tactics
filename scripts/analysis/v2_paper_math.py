"""V2-A / V2-A.1 light paper math for Ruleset v2.0 (docs/v2/BALANCE_HYPOTHESES_V2.md).

Standard library only. NOT an AI simulation: no board, no opponent, no legality beyond the
"required own unit type exists" check. Card draws follow docs/v2/AP_AND_DECK_SPEC_V2.md §3
(5 opening cards after both deployments lock, +1 at the start of every own turn including the
first, hand limit 8 with the new card burned, invalid cards auto-discarded and redrawn, and the
V2-A.1 draw-batch isolation: auto-discarded, burned, REGROUP-discarded and the resolving source
card never take part in the batch's reshuffle and enter the discard pile only when it ends).

    python3 scripts/analysis/v2_paper_math.py            # markdown report to stdout
    python3 scripts/analysis/v2_paper_math.py --n 20000 --seed 20261212
"""
import argparse
import random

# id: (zh name, category, AP, required own unit types (any of) or None)
CARDS = {
    "MOBILIZE": ("調兵", "MOVE", 1, None),
    "MARCH": ("行軍", "MOVE", 2, {"INFANTRY"}),
    "GALLOP": ("疾行", "MOVE", 1, {"CAVALRY"}),
    "REPOSITION": ("轉陣", "MOVE", 2, {"ARCHER"}),
    "RETREAT": ("撤軍", "MOVE", 1, None),
    "FORCED_MARCH": ("急行軍", "MOVE", 2, None),
    "SWAP_POSITIONS": ("換防", "MOVE", 2, None),
    "FULL_ADVANCE": ("全軍出擊", "MOVE", 5, None),
    "ATTACK": ("進擊", "ATTACK", 1, None),
    "ASSAULT": ("破軍", "ATTACK", 2, None),
    "HEAVY_STRIKE": ("重擊", "ATTACK", 4, {"KING", "INFANTRY", "CAVALRY"}),
    "PINCER": ("夾擊", "ATTACK", 3, None),
    "ARROW_VOLLEY": ("萬箭齊發", "ATTACK", 3, {"ARCHER"}),
    "CAVALRY_CHARGE": ("鐵騎衝鋒", "ATTACK", 3, {"CAVALRY"}),
    "PRECISE_SHOT": ("精準射擊", "ATTACK", 2, {"ARCHER"}),
    "SWEEP": ("橫掃千軍", "ATTACK", 4, {"INFANTRY"}),
    "DECISIVE_BATTLE": ("決戰", "ATTACK", 6, None),
    "FORTIFY": ("堅守陣地", "DEFENSE", 1, {"INFANTRY"}),
    "PROTECT_KING": ("護駕", "DEFENSE", 2, None),
    "RESCUE": ("救援", "DEFENSE", 2, None),
    "IRON_WALL": ("鐵壁", "DEFENSE", 4, None),
    "STRONGHOLD": ("固若金湯", "DEFENSE", 3, {"INFANTRY", "ARCHER", "CAVALRY"}),
    "FIRST_STRIKE": ("先發制人", "TACTIC", 2, None),
    "HIT_AND_RUN": ("邊打邊退", "TACTIC", 2, None),
    "VALOR": ("奮勇", "TACTIC", 2, None),
    "CHAIN_ATTACK": ("連環計", "TACTIC", 3, None),
    "MILITARY_ORDER": ("軍令", "RESOURCE", 2, None),
    "SCOUT": ("偵察", "RESOURCE", 1, None),
    "REGROUP": ("整軍", "RESOURCE", 1, None),
    "SUPPLY": ("補給", "RESOURCE", 4, None),
    "LAST_STAND": ("背水一戰", "RESOURCE", 0, None),
    "LIGHTNING": ("落雷", "DISASTER", 3, None),
    "HEAVENLY_FIRE": ("天火", "DISASTER", 5, None),
    "EARTHQUAKE": ("地裂", "DISASTER", 6, None),
    "FOG": ("迷霧", "DISASTER", 2, None),
    "FROST": ("寒霜", "DISASTER", 3, None),
}

DEFAULT_DECK = {
    "MOBILIZE": 3, "MARCH": 2, "GALLOP": 2, "REPOSITION": 1, "RETREAT": 1,
    "ATTACK": 3, "ASSAULT": 2, "PINCER": 1, "ARROW_VOLLEY": 1, "CAVALRY_CHARGE": 1,
    "PRECISE_SHOT": 1,
    "FORTIFY": 1, "PROTECT_KING": 1, "RESCUE": 1,
    "FIRST_STRIKE": 2, "HIT_AND_RUN": 1,
    "MILITARY_ORDER": 2, "SCOUT": 1, "REGROUP": 1, "SUPPLY": 1,
    "LIGHTNING": 1,
}

# Functional test decks (DEFAULT_DECKS_V2 §2): coverage only, not balance proposals.
# V2-B core cards (DEVELOPMENT_PLAN_V2): the only definitions implemented in V2-B.
CORE_CARDS = (
    "MOBILIZE", "GALLOP", "RETREAT", "ATTACK", "ASSAULT", "PINCER", "FIRST_STRIKE", "FORTIFY",
    "PROTECT_KING", "MILITARY_ORDER", "SUPPLY", "LAST_STAND",
)

TEST_DECKS = {
    "V2_CORE_TEST": {
        "MOBILIZE": 4, "GALLOP": 3, "RETREAT": 2, "ATTACK": 4, "ASSAULT": 3, "PINCER": 2,
        "FIRST_STRIKE": 2, "FORTIFY": 2, "PROTECT_KING": 2, "MILITARY_ORDER": 2, "SUPPLY": 2,
        "LAST_STAND": 2,
    },
    "V2_TEST_TACTICS": {
        "FORCED_MARCH": 2, "SWAP_POSITIONS": 2, "FULL_ADVANCE": 2, "HEAVY_STRIKE": 2, "SWEEP": 2,
        "DECISIVE_BATTLE": 2, "VALOR": 2, "CHAIN_ATTACK": 2, "LAST_STAND": 2,
        "MOBILIZE": 4, "ATTACK": 4, "ASSAULT": 2, "MILITARY_ORDER": 2,
    },
    "V2_TEST_CONTROL": {
        "IRON_WALL": 2, "STRONGHOLD": 2, "HEAVENLY_FIRE": 2, "EARTHQUAKE": 2, "FOG": 2, "FROST": 2,
        "LAST_STAND": 2, "MOBILIZE": 4, "ATTACK": 4, "ASSAULT": 2, "SUPPLY": 2, "PROTECT_KING": 2,
        "RESCUE": 2,
    },
}

# net hand change when played (the card itself leaves the hand): draws − 1
RESOURCE_NET = {"MILITARY_ORDER": 1, "SUPPLY": 2, "SCOUT": 0, "REGROUP": 0}
EARLY_MOVE = {"MOBILIZE", "MARCH", "GALLOP", "REPOSITION", "FORCED_MARCH", "FULL_ADVANCE"}

ARMIES = {
    "均衡（王+步2+弓2+馬2）": {"KING", "INFANTRY", "ARCHER", "CAVALRY"},
    "無騎兵（王+步3+弓3）": {"KING", "INFANTRY", "ARCHER"},
    "純步兵（王+步4）": {"KING", "INFANTRY"},
    "純弓兵（王+弓4）": {"KING", "ARCHER"},
    "純騎兵（王+馬4）": {"KING", "CAVALRY"},
    "僅主帥": {"KING"},
}


def valid(card, army):
    need = CARDS[card][3]
    return need is None or bool(need & army)


def deck_list(deck):
    return [c for c, n in deck.items() for _ in range(n)]


class Player:
    """Card zones of one seat (spec §3). deck[0] = top. `isolated` is the current draw batch's
    isolation area (never reshuffled during the batch)."""

    def __init__(self, deck, army, rng, order=None):
        self.rng = rng
        self.army = army
        if order is None:
            self.deck = deck_list(deck)
            rng.shuffle(self.deck)
        else:
            self.deck = list(order)
        self.discard = []
        self.hand = []
        self.redraws = 0
        self.burned = 0
        self.checked = []  # card positions examined in the last batch (test hook)

    def total(self):
        return len(self.deck) + len(self.hand) + len(self.discard)

    def draw(self, k, isolate=()):
        """One draw batch of k valid cards (spec §3.2). `isolate` = cards already moved out of
        the hand for this batch (REGROUP discards, in declared order). Auto-discarded and burned
        cards join the isolation area in check order. The isolation area reaches the discard pile
        when the batch ends. The resolving SOURCE card is never part of it: callers add it after
        the effect completes (spec order: REGROUP discards → isolated cards → source card)."""
        isolated = list(isolate)
        self.checked = []
        got = 0
        reshuffled = False
        while got < k:
            if not self.deck:
                if not self.discard or reshuffled:
                    break
                self.deck = self.discard
                self.discard = []
                self.rng.shuffle(self.deck)
                reshuffled = True
            c = self.deck.pop(0)
            self.checked.append(c)
            if not valid(c, self.army):
                isolated.append(c)
                self.redraws += 1
                continue
            got += 1  # a burned valid card still counts as a draw
            if len(self.hand) >= 8:
                isolated.append(c)
                self.burned += 1
            else:
                self.hand.append(c)
        self.discard.extend(isolated)
        return got

    def play_draw_card(self, card, n):
        """MILITARY_ORDER / SUPPLY: the card is resolving (outside every zone) during its draw
        batch and enters the discard pile last, after the batch's isolated cards."""
        self.hand.remove(card)
        got = self.draw(n)
        self.discard.append(card)
        return got

    def regroup(self, discards):
        """REGROUP: discard 1–2 other hand cards (isolated, declared order), draw as many, then
        the resolving REGROUP card enters the discard pile last."""
        self.hand.remove("REGROUP")
        for c in discards:
            self.hand.remove(c)
        got = self.draw(len(discards), isolate=list(discards))
        self.discard.append("REGROUP")
        return got

    def scout(self):
        """SCOUT (simplified, OD-04/OD-05 recommendations): look at up to 3 top cards without
        reshuffling unless the deck is empty; take the most expensive valid card; the rest go to
        the bottom in their original order. The source card is resolving until the end."""
        self.hand.remove("SCOUT")
        if not self.deck and self.discard:
            self.deck = self.discard
            self.discard = []
            self.rng.shuffle(self.deck)
        look = self.deck[:3]
        self.deck = self.deck[3:]
        ok = [c for c in look if valid(c, self.army)]
        pick = max(ok, key=lambda c: (CARDS[c][2], c)) if ok else None
        if pick is not None:
            look.remove(pick)
            self.hand.append(pick)
        self.deck.extend(look)  # unpicked cards (valid or not) to the bottom, original order
        self.discard.append("SCOUT")  # source card last


def opening(deck, army, n, seed):
    """Own turn 1: AP 1, 6 cards (5 + first draw)."""
    rng = random.Random(seed)
    no_move1 = no_play1 = 0
    no_move_by3 = 0
    redraw_open = 0
    for _ in range(n):
        p = Player(deck, army, rng)
        p.draw(5)
        p.draw(1)
        redraw_open += p.redraws
        h = p.hand
        if not any(c in EARLY_MOVE and CARDS[c][2] <= 1 for c in h):
            no_move1 += 1
        if not any(CARDS[c][2] <= 1 for c in h):
            no_play1 += 1
        # by own turn 3 (cards seen: 5+3, AP 1/2/3): any early move card at any turn cost ≤ AP
        seen = list(h)
        p.draw(1)
        seen2 = list(p.hand)
        p.draw(1)
        seen3 = list(p.hand)
        moved = (
            any(c in EARLY_MOVE and CARDS[c][2] <= 1 for c in seen)
            or any(c in EARLY_MOVE and CARDS[c][2] <= 2 for c in seen2)
            or any(c in EARLY_MOVE and CARDS[c][2] <= 3 for c in seen3)
        )
        if not moved:
            no_move_by3 += 1
    return no_move1 / n, no_play1 / n, no_move_by3 / n, redraw_open / n


def ap_curve(deck, army, n, seed, turns=30):
    """IDEALISED GREEDY play model (not a strict theoretical bound): every card is assumed
    legal and is played as soon as it is affordable, most expensive first. Simplifications:
    SCOUT takes the most expensive valid card it sees; REGROUP discards the cheapest other hand
    card (if any) and draws one; LAST_STAND is not in the balanced deck. Returns per own turn:
    mean AP used, hand size at turn end, P(empty hand), cumulative burned cards."""
    rng = random.Random(seed)
    used = [0.0] * turns
    hand = [0.0] * turns
    burned = [0.0] * turns
    empty = [0.0] * turns
    for _ in range(n):
        p = Player(deck, army, rng)
        p.draw(5)
        for t in range(turns):
            p.draw(1)
            ap = min(t + 1, 10)
            spent = 0
            while True:
                options = [c for c in p.hand if CARDS[c][2] <= ap - spent and c != "LAST_STAND"]
                if "REGROUP" in options and len(p.hand) < 2:
                    options.remove("REGROUP")
                if not options:
                    break
                c = max(options, key=lambda x: (CARDS[x][2], x))
                spent += CARDS[c][2]
                if c == "MILITARY_ORDER":
                    p.play_draw_card(c, 2)
                elif c == "SUPPLY":
                    p.play_draw_card(c, 3)
                elif c == "SCOUT":
                    p.scout()
                elif c == "REGROUP":
                    rest = [x for x in p.hand if x != "REGROUP"]
                    p.regroup([min(rest, key=lambda x: (CARDS[x][2], x))])
                else:
                    p.hand.remove(c)
                    p.discard.append(c)
            used[t] += spent
            hand[t] += len(p.hand)
            burned[t] += p.burned
            empty[t] += 1 if not p.hand else 0
    return [(t + 1, min(t + 1, 10), used[t] / n, hand[t] / n, empty[t] / n, burned[t] / n)
            for t in range(turns)]


# King burst (V2-A.1): damage per card against an UNSHIELDED king (no counter bonus vs king).
# Each scenario states which attackers are already in range; cards that need attackers the
# scenario lacks are unusable. FIRST_STRIKE / HIT_AND_RUN assume a legal move cell exists.
BURST_SCENARIOS = {
    "A：一枚步兵或騎兵貼近": {
        "ATTACK": (1, 1), "ASSAULT": (2, 2), "HEAVY_STRIKE": (4, 3), "CHAIN_ATTACK": (3, 2),
        "FIRST_STRIKE": (2, 1), "HIT_AND_RUN": (2, 1), "DECISIVE_BATTLE": (6, 1),
    },
    "B：一枚步兵貼近 + 一枚弓兵在射程": {
        "ATTACK": (1, 1), "ASSAULT": (2, 2), "HEAVY_STRIKE": (4, 3), "CHAIN_ATTACK": (3, 2),
        "FIRST_STRIKE": (2, 1), "HIT_AND_RUN": (2, 1), "DECISIVE_BATTLE": (6, 2),
        "PINCER": (3, 2), "PRECISE_SHOT": (2, 1), "ARROW_VOLLEY": (3, 1),
    },
    "C：兩枚弓兵在射程": {
        "ATTACK": (1, 1), "ASSAULT": (2, 2), "CHAIN_ATTACK": (3, 2), "HIT_AND_RUN": (2, 1),
        "DECISIVE_BATTLE": (6, 2), "PINCER": (3, 2), "PRECISE_SHOT": (2, 1),
        "ARROW_VOLLEY": (3, 2),
    },
}


def best_damage(hand, ap, table):
    """0/1 knapsack over the actual hand (each card once)."""
    best = [0] * (ap + 1)
    for c in hand:
        if c not in table:
            continue
        cost, dmg = table[c]
        if cost > ap:
            continue
        for a in range(ap, cost - 1, -1):
            best[a] = max(best[a], best[a - cost] + dmg)
    return best[ap]


def min_ap_for(target, table, limits=None):
    """Least AP for >= target damage with ARBITRARY cards (limits=None) or the deck's copies."""
    items = []
    for c, (cost, dmg) in table.items():
        k = 6 if limits is None else limits.get(c, 0)
        items += [(cost, dmg)] * k
    best = {0: 0}
    for cost, dmg in items:
        for a, d in list(best.items()):
            na = a + cost
            if best.get(na, -1) < d + dmg:
                best[na] = d + dmg
    ok = [a for a, d in best.items() if d >= target]
    return min(ok) if ok else None


def king_burst(deck, army, n, seed, t_own, table):
    """P(the cards SEEN by own turn t can deal >= 4 to an unshielded king within that turn's AP).
    Holding model: no card is spent before turn t (an upper-side estimate)."""
    rng = random.Random(seed)
    hits = 0
    for _ in range(n):
        p = Player(deck, army, rng)
        p.draw(5)
        for _ in range(t_own):
            p.draw(1)
        if best_damage(p.hand, min(t_own, 10), table) >= 4:
            hits += 1
    return hits / n


def thinning(deck, army):
    total = sum(deck.values())
    dead = sum(n for c, n in deck.items() if not valid(c, army))
    eff = total - dead
    res = sum(n for c, n in deck.items() if CARDS[c][1] == "RESOURCE" and valid(c, army))
    mv = sum(n for c, n in deck.items() if c in EARLY_MOVE and valid(c, army))
    return total, dead, eff, res / eff if eff else 0, mv / eff if eff else 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=20000)
    ap.add_argument("--seed", type=int, default=20261212)
    a = ap.parse_args()
    d = DEFAULT_DECK
    total = sum(d.values())
    avg = sum(CARDS[c][2] * k for c, k in d.items()) / total
    print(f"# V2 paper math (n = {a.n}, seed = {a.seed})\n")
    print(f"- 預設牌組：{total} 張、{len(d)} 種、平均 {avg:.2f} AP；"
          f"不在牌組的種類 {len(CARDS) - len(d)}。\n")
    print("## 1. 開局（己方第 1 回合：AP 1、6 張）\n")
    print("| 陣容 | 開局自動重抽（張） | 無 1 AP 推進移動牌 | 無任何 ≤1 AP 卡 | 前 3 個己方回合都無可負擔推進移動牌 |")
    print("|---|---:|---:|---:|---:|")
    for name, army in ARMIES.items():
        m1, p1, m3, rd = opening(d, army, a.n, a.seed)
        print(f"| {name} | {rd:.2f} | {m1:.1%} | {p1:.1%} | {m3:.1%} |")
    print("\n## 2. 有效牌組（自動重抽造成的牌組變薄）\n")
    print("| 陣容 | 無效張數 | 有效張數 | 資源牌比例 | 推進移動牌比例 |")
    print("|---|---:|---:|---:|---:|")
    for name, army in ARMIES.items():
        t, dead, eff, res, mv = thinning(d, army)
        print(f"| {name} | {dead} | {eff} | {res:.1%} | {mv:.1%} |")
    print("\n## 3. 理想化貪婪出牌模型（均衡陣容；每張牌都假設合法、能用就用）\n")
    print("| 己方回合 | maxAP | 平均使用 AP | 閒置率 | 回合末手牌 | 手牌全空機率 | 累計滿手燒牌 |")
    print("|---:|---:|---:|---:|---:|---:|---:|")
    for t, mx, u, h, e, b in ap_curve(d, ARMIES["均衡（王+步2+弓2+馬2）"], a.n // 4, a.seed):
        if t in (1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30):
            print(f"| {t} | {mx} | {u:.2f} | {1 - u / mx:.0%} | {h:.2f} | {e:.0%} | {b:.2f} |")
    print("\n## 4. 主帥爆發（無護盾主帥 HP 4；持有模型：第 t 回合前不扣牌）\n")
    print("| 情境 | 任意卡牌組合最少 AP | 均衡牌組張數限制下最少 AP | 第 4 回合 | 第 5 回合 | 第 6 回合 | 第 8 回合 |")
    print("|---|---:|---:|---:|---:|---:|---:|")
    army = ARMIES["均衡（王+步2+弓2+馬2）"]
    for name, table in BURST_SCENARIOS.items():
        free = min_ap_for(4, table)
        fixed = min_ap_for(4, table, d)
        probs = [king_burst(d, army, a.n, a.seed, t, table) for t in (4, 5, 6, 8)]
        print(f"| {name} | {free} | {fixed} | " + " | ".join(f"{x:.1%}" for x in probs) + " |")


if __name__ == "__main__":
    main()
