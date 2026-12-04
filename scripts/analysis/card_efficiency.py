"""14.6 Card Efficiency — every card mode vs. basic commands, per ruleset version.

Run: python3 scripts/analysis/card_efficiency.py [version ...]
Output: scripts/analysis/output/<version>/card_efficiency.{md,json}

Static per-use model: "basic-equivalent AP" = AP needed to reproduce the same
number of attacks / moves with Basic Attack / Basic Move. Extra damage, cavalry
distance > 1, archer orthogonal step, shields and card cycling cannot be
reproduced by basic commands and are listed separately. This is NOT a usage
rate; board-aware legal utility needs the Phase 1 engine.
"""
import sys

import rulesets
from common import header, save
from rulesets import ZH


def card_modes(rs):
    ap = rs["card_ap"]
    conv = rs["volley_charge_generic"] == "tactical_conversion"
    generic_vc = (dict(convert=True), "0 AP：棄此卡抽 1（每回合共用 1 次）", 0) if conv else (dict(attacks=[0]), "任意 1 枚普通攻擊", 1)
    return [
        ("ASSAULT", "唯一", ap["ASSAULT"], "任意 1", dict(attacks=[1])),
        ("HEAVY_STRIKE", "唯一", ap["HEAVY_STRIKE"], "任意 1", dict(attacks=[2])),
        ("PINCER", "唯一", ap["PINCER"], "2 枚不同棋子、同一目標", dict(attacks=[0, 0])),
        ("MOBILIZE", "唯一", ap["MOBILIZE"], "任意 1", dict(moves=["normal"])),
        ("MARCH", "專屬", ap["MARCH"], "≤2 步兵", dict(moves=["inf", "inf"])),
        ("MARCH", "通用", 1, "任意 1", dict(moves=["normal"])),
        ("GALLOP", "專屬", ap["GALLOP"], "1 騎兵", dict(moves=["cav4"])),
        ("GALLOP", "通用", 1, "任意 1", dict(moves=["normal"])),
        ("REPOSITION", "專屬", ap["REPOSITION"], "≤2 弓兵", dict(moves=["arc8", "arc8"])),
        ("REPOSITION", "通用", 1, "任意 1", dict(moves=["normal"])),
        ("ARROW_VOLLEY", "專屬", ap["ARROW_VOLLEY"], "≤2 弓兵", dict(attacks=[0, 0])),
        ("ARROW_VOLLEY", "通用", generic_vc[2], generic_vc[1], generic_vc[0]),
        ("CAVALRY_CHARGE", "專屬", ap["CAVALRY_CHARGE"], "1 騎兵", dict(moves=["cav3"], attacks=[0])),
        ("CAVALRY_CHARGE", "通用", generic_vc[2], generic_vc[1], generic_vc[0]),
        ("FORTIFY", "專屬", ap["FORTIFY"], "1 步兵", dict(shield=2)),
        ("FORTIFY", "通用", 1, "任意 1（含主帥）", dict(shield=1)),
    ]


def analyse(rs):
    rows = []
    for cid, mode, ap, target, e in card_modes(rs):
        attacks = e.get("attacks", [])
        moves = e.get("moves", [])
        beq = len(attacks) + len(moves)
        unique = []
        if sum(attacks):
            unique.append(f"+{sum(attacks)} 傷害")
        for m in moves:
            unique.append({"cav4": "騎兵直線 4", "cav3": "騎兵直線 3", "arc8": "弓兵十字一格（換色）",
                           "normal": "僅騎兵：3 格 vs 1 格", "inf": ""}[m])
        unique = [u for u in dict.fromkeys(unique) if u]
        if "shield" in e:
            unique.append(f"護盾 {e['shield']}")
        if e.get("convert"):
            unique.append("循環 1 張牌（不耗 AP）")
        saved = beq - ap
        if e.get("convert"):
            verdict = "資源轉換：不增加行動，換一張可能有用的牌"
        elif saved <= 0 and not unique:
            verdict = "**相對基礎指令零收益**"
        elif unique == ["僅騎兵：3 格 vs 1 格"]:
            verdict = "只對騎兵有收益"
        elif saved > 0:
            verdict = f"省 {saved} AP" + (f"＋{'、'.join(unique)}" if unique else "")
        else:
            verdict = "、".join(unique)
        dpa = (len(attacks) + sum(attacks)) / ap if attacks and ap else None
        rows.append(dict(card=cid, zh=ZH[cid], count=rs["deck"][cid], mode=mode, ap=ap, target=target,
                         basic_equiv_ap=beq, ap_saved=saved, dmg_per_ap=dpa, unique=unique, verdict=verdict))
    return rows


def main(version):
    rs = rulesets.get(version)
    rows = analyse(rs)
    other = rulesets.CONTROL if version != rulesets.CONTROL else rulesets.BASELINE
    L = header("Card Efficiency", version, [
        "傷害/AP 以對非相剋目標、基礎傷害 1 計算",
        "省下 AP = 用基礎指令重現同樣攻擊 / 移動次數所需 AP − 卡牌 AP",
        "這是卡池結構分析（composition-free），不是實際使用率；實際可用率需 Phase 1 Engine（見 BALANCE_SIMULATION_SPEC）"])
    L += ["| 卡牌 | 模式 | 張數 | AP | 適用 | 基礎等價 AP | 省下 AP | 傷害/AP | 基礎指令無法重現 | 判定 |",
          "|---|---|---:|---:|---|---:|---:|---:|---|---|"]
    for r in rows:
        dpa = "—" if r["dmg_per_ap"] is None else f"{r['dmg_per_ap']:.2f}"
        L.append(f"| {r['zh']} {r['card']} | {r['mode']} | {r['count']} | {r['ap']} | {r['target']} | {r['basic_equiv_ap']} | "
                 f"{r['ap_saved']:+d} | {dpa} | {'；'.join(r['unique']) or '無'} | {r['verdict']} |")
    zero = [f"{r['zh']}（{r['mode']}）" for r in rows if "零收益" in r["verdict"]]
    cav_only = [f"{r['zh']}（{r['mode']}）" for r in rows if r["verdict"] == "只對騎兵有收益"]
    long_move = sum(rs["deck"][c] for c in ("MOBILIZE", "MARCH", "GALLOP", "REPOSITION", "CAVALRY_CHARGE"))
    L += ["", "## 結論（計算結果）", "",
          f"- 零收益模式：{', '.join(zero) or '無'}。",
          f"- 只對騎兵有收益的模式：{', '.join(cav_only)}。",
          f"- 可讓騎兵移動 >1 格的卡（含通用效果）：{long_move}/30。",
          f"- 牌組：" + "、".join(f"{ZH[c]}×{rs['deck'][c]}" for c in rulesets.CARD_IDS) + f"（合計 {sum(rs['deck'].values())}）。",
          f"- 對照版本請見 `output/{other}/card_efficiency.md`。"]
    save(version, "card_efficiency.md", "\n".join(L) + "\n")
    save(version, "card_efficiency.json", dict(version=version, rows=rows))
    print(f"[{version}] zero-value modes: {zero}")


if __name__ == "__main__":
    for v in (sys.argv[1:] or [rulesets.CONTROL, rulesets.BASELINE]):
        main(v)
