"""14.6 Card Efficiency — compare every card (exclusive & generic mode) with basic commands.

Run: python3 scripts/analysis/card_efficiency.py
Output: scripts/analysis/output/card_efficiency.md / .json

Model (static, per-use): value is measured as "AP saved vs. reproducing the same
outcome with Basic Move / Basic Attack", plus extra damage / distance that basic
commands cannot reproduce at all. A card is also a consumed resource (1 card).
"""
from common import save

BASIC = dict(move_ap=1, attack_ap=1)

# Each entry: (id, zh, count, mode, ap, units_required, effect dict)
# effect: attacks = list of extra damage per attack, moves = list of (unit, max_cells)
CARDS = [
    ("ASSAULT", "破軍", 6, "唯一", 1, "任意 1", dict(attacks=[1])),
    ("HEAVY_STRIKE", "重擊", 2, "唯一", 2, "任意 1", dict(attacks=[2])),
    ("PINCER", "夾擊", 2, "唯一", 2, "2 枚不同棋子、同一目標", dict(attacks=[0, 0])),
    ("MOBILIZE", "調兵", 4, "唯一", 1, "任意 1", dict(moves=[("normal", 1)])),
    ("MARCH", "行軍", 3, "專屬", 1, "≤2 步兵", dict(moves=[("inf", 1), ("inf", 1)])),
    ("MARCH", "行軍", 3, "通用", 1, "任意 1", dict(moves=[("normal", 1)])),
    ("GALLOP", "疾行", 3, "專屬", 1, "1 騎兵", dict(moves=[("cav", 4)])),
    ("GALLOP", "疾行", 3, "通用", 1, "任意 1", dict(moves=[("normal", 1)])),
    ("REPOSITION", "轉陣", 2, "專屬", 1, "≤2 弓兵", dict(moves=[("arc8", 1), ("arc8", 1)])),
    ("REPOSITION", "轉陣", 2, "通用", 1, "任意 1", dict(moves=[("normal", 1)])),
    ("ARROW_VOLLEY", "萬箭齊發", 3, "專屬", 2, "≤2 弓兵", dict(attacks=[0, 0])),
    ("ARROW_VOLLEY", "萬箭齊發", 3, "通用", 1, "任意 1", dict(attacks=[0])),
    ("CAVALRY_CHARGE", "鐵騎衝鋒", 2, "專屬", 1, "1 騎兵", dict(moves=[("cav", 3)], attacks=[0])),
    ("CAVALRY_CHARGE", "鐵騎衝鋒", 2, "通用", 1, "任意 1", dict(attacks=[0])),
    ("FORTIFY", "堅守陣地", 3, "專屬", 1, "1 步兵", dict(shield=2)),
    ("FORTIFY", "堅守陣地", 3, "通用", 1, "任意 1", dict(shield=1)),
]


def basic_equivalent_ap(e):
    """AP needed to reproduce the *positional/attack count* part with basic commands.
    Extra damage, cavalry distance >1, diagonal->orthogonal archer step and shields
    cannot be reproduced at all; they are reported separately."""
    ap = 0
    ap += len(e.get("attacks", []))
    ap += len(e.get("moves", []))
    return ap


def main():
    rows = []
    for cid, zh, n, mode, ap, units, e in CARDS:
        beq = basic_equivalent_ap(e)
        extra_dmg = sum(e.get("attacks", []))
        unique = []
        if extra_dmg:
            unique.append(f"+{extra_dmg} 傷害")
        for kind, cells in e.get("moves", []):
            if kind == "cav":
                unique.append(f"騎兵直線 {cells} 格（基礎只有 1）")
            if kind == "normal":
                unique.append("僅對騎兵有差異：3 格 vs 1 格")
            if kind == "arc8":
                unique.append("弓兵十字 1 格（換色）")
        if "shield" in e:
            unique.append(f"護盾 {e['shield']}")
        ap_saved = beq - ap
        attacks = len(e.get("attacks", []))
        dmg_total_vs_neutral = attacks * 1 + extra_dmg  # vs. non-counter target, base 1
        rows.append(dict(id=cid, zh=zh, count=n, mode=mode, ap=ap, units=units, basic_equiv_ap=beq,
                         ap_saved=ap_saved, unique=unique, dmg_per_ap=(dmg_total_vs_neutral / ap) if attacks else None,
                         actions_per_ap=(attacks + len(e.get("moves", []))) / ap))

    verdict = {
        ("ASSAULT", "唯一"): "核心卡。1 AP 傷害 2（對非相剋目標），為最高傷害/AP。",
        ("HEAVY_STRIKE", "唯一"): "傷害/AP 1.5，低於破軍 2.0；唯一價值是單一攻擊者一次 +2（HP3 主帥一擊斃）。",
        ("PINCER", "唯一"): "**等同兩次 Basic Attack 且多一個同目標限制 → 嚴格劣於基礎指令**（還消耗 1 張卡）。",
        ("MOBILIZE", "唯一"): "對步/弓/王與 Basic Move 完全相同；只對騎兵有用。且與行軍/疾行/轉陣的通用效果完全相同 → 被三者支配。",
        ("MARCH", "專屬"): "兩步兵各 1 格只花 1 AP，省 1 AP。",
        ("MARCH", "通用"): "= 調兵。",
        ("GALLOP", "專屬"): "騎兵 4 格，基礎指令無法重現。",
        ("GALLOP", "通用"): "= 調兵。",
        ("REPOSITION", "專屬"): "兩弓兵各 1 格（八方向）只花 1 AP，省 1 AP 並可換色。",
        ("REPOSITION", "通用"): "= 調兵。",
        ("ARROW_VOLLEY", "專屬"): "**2 AP 換兩次普通攻擊 = 兩次 Basic Attack → 零收益，嚴格劣於基礎指令**。",
        ("ARROW_VOLLEY", "通用"): "**= Basic Attack，零收益**。",
        ("CAVALRY_CHARGE", "專屬"): "移動 3 + 攻擊只花 1 AP（基礎需 2 AP 且只能移 1 格）→ 省 1 AP，非常強。",
        ("CAVALRY_CHARGE", "通用"): "**= Basic Attack，零收益**。",
        ("FORTIFY", "專屬"): "步兵護盾 2，基礎指令無法重現。",
        ("FORTIFY", "通用"): "任意棋子（含主帥）護盾 1。主帥護盾使 HP3 主帥可抵擋重擊。",
    }

    L = ["# Card Efficiency (generated)", "",
         "傷害/AP 以「對非相剋目標、基礎傷害 1」計算。省下 AP = 用基礎指令重現同樣行動次數所需 AP − 卡牌 AP。", "",
         "| 卡牌 | 模式 | 張數 | AP | 適用 | 基礎指令等價 AP | 省下 AP | 傷害/AP | 行動數/AP | 基礎指令無法重現的部分 | 判定 |",
         "|---|---|---:|---:|---|---:|---:|---:|---:|---|---|"]
    for r in rows:
        dpa = "—" if r["dmg_per_ap"] is None else f"{r['dmg_per_ap']:.2f}"
        L.append(f"| {r['zh']} {r['id']} | {r['mode']} | {r['count']} | {r['ap']} | {r['units']} | {r['basic_equiv_ap']} | "
                 f"{r['ap_saved']:+d} | {dpa} | {r['actions_per_ap']:.2f} | {'；'.join(r['unique']) or '無'} | {verdict[(r['id'], r['mode'])]} |")
    L.append("")
    L += ["## 參照：基礎指令", "", "| 指令 | AP | 傷害/AP | 行動數/AP |", "|---|---:|---:|---:|",
          "| Basic Attack | 1 | 1.00 | 1.00 |", "| Basic Move | 1 | — | 1.00 |", ""]

    zero = [f"{r['zh']}（{r['mode']}）" for r in rows if r["ap_saved"] <= 0 and not r["unique"]]
    cav_only = [f"{r['zh']}（{r['mode']}）" for r in rows if r["unique"] and all("僅對騎兵" in u for u in r["unique"])]
    L += ["## 結論（計算結果）", "",
          f"- 相對基礎指令**完全沒有增益**（AP 不省、也無獨特效果）：{', '.join(zero)}。",
          f"- 只對騎兵有增益（對其他兵種 = Basic Move）：{', '.join(cav_only)} → 對無騎兵陣容（F04 箭雨、F05 重步兵）等同 Basic Move。",
          "- 卡組中可讓騎兵移動 >1 格的卡：調兵4 + 行軍3(通用) + 疾行3 + 轉陣2(通用) + 鐵騎衝鋒2 = **14/30**。",
          "- 最高 AP 效率：破軍（2 傷害/AP）、鐵騎衝鋒專屬（省 1 AP 並移動 3）、行軍/轉陣專屬（省 1 AP）。",
          "- 單一兵種依賴：行軍(步)、疾行(馬)、轉陣(弓)、萬箭齊發(弓)、鐵騎衝鋒(馬)、堅守陣地(步) 的專屬效果。"]

    # Usage expectation per formation (static: fraction of the deck that has a non-zero-value mode)
    forms = {"F01 均衡": (2, 2, 2), "F02 鐵壁": (4, 1, 1), "F03 騎兵": (0, 1, 4), "F04 箭雨": (2, 4, 0),
             "F05 重步兵": (4, 2, 0), "F06 弓騎": (0, 4, 2), "F07 步騎": (4, 0, 2), "F08 混合突擊": (1, 1, 3)}

    def useful(card, f):
        i, a, c = f
        return {
            "ASSAULT": True, "HEAVY_STRIKE": True, "PINCER": False,
            "MOBILIZE": c > 0, "MARCH": i >= 2 or c > 0, "GALLOP": c > 0, "REPOSITION": a > 0 or c > 0,
            "ARROW_VOLLEY": False, "CAVALRY_CHARGE": c > 0, "FORTIFY": True,
        }[card]

    counts = {}
    for cid, zh, n, mode, *_ in CARDS:
        counts[cid] = n
    L += ["", "## 各陣容「有正收益」的卡牌張數（靜態估計，假設：夾擊、萬箭齊發無收益；行軍需 ≥2 步兵或有騎兵）", "",
          "| 陣容 | 有收益張數 / 30 | 比例 |", "|---|---:|---:|"]
    usage = {}
    for fn, f in forms.items():
        u = sum(n for cid, n in counts.items() if useful(cid, f))
        usage[fn] = u
        L.append(f"| {fn} | {u} | {u / 30:.0%} |")
    L.append("")
    L.append("（此為卡池結構分析，非實際使用率；實際使用率需 Phase 1 模擬。）")
    save("card_efficiency.md", "\n".join(L) + "\n")
    save("card_efficiency.json", {"rows": rows, "useful_cards_per_formation": usage})
    print("\n".join(L))


if __name__ == "__main__":
    main()
