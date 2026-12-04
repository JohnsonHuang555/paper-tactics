"""Versioned ruleset parameters used by every analysis script.

v1.0-original : original movement (everything orthogonal 1; cavalry card move <=3 WITH turning)
v1.1-original : differentiated movement + original card numbers (PR #1 review baseline)
v1.2-baseline : Phase 0.1 product decisions — the MVP development baseline

Values here must match docs/GAME_RULES.md and docs/CARD_CATALOG.md.
tests/test_ruleset_consistency.py enforces deck size 30 / 10 card types.
"""
from copy import deepcopy

CARD_IDS = ["ASSAULT", "HEAVY_STRIKE", "PINCER", "MOBILIZE", "MARCH", "GALLOP",
            "REPOSITION", "ARROW_VOLLEY", "CAVALRY_CHARGE", "FORTIFY"]

ZH = {"ASSAULT": "破軍", "HEAVY_STRIKE": "重擊", "PINCER": "夾擊", "MOBILIZE": "調兵", "MARCH": "行軍",
      "GALLOP": "疾行", "REPOSITION": "轉陣", "ARROW_VOLLEY": "萬箭齊發", "CAVALRY_CHARGE": "鐵騎衝鋒",
      "FORTIFY": "堅守陣地"}

_V11 = {
    "version": "v1.1-original",
    "units": {
        "KING": dict(hp=3, dmg=1, cost=0, max=1),
        "INFANTRY": dict(hp=4, dmg=1, cost=3, max=4),
        "ARCHER": dict(hp=2, dmg=1, cost=3, max=4),
        "CAVALRY": dict(hp=3, dmg=1, cost=4, max=4),
    },
    "counters": {("ARCHER", "INFANTRY"): 1, ("INFANTRY", "CAVALRY"): 1, ("CAVALRY", "ARCHER"): 1},
    "army": dict(budget=20, max_non_king=6),
    "movement": dict(
        KING="eight_step", INFANTRY="orth_step", ARCHER="diag_step", CAVALRY_BASIC="orth_line1",
        CAVALRY_NORMAL="orth_line3", GALLOP="orth_line4", REPOSITION="eight_step",
    ),
    "deck": {"ASSAULT": 6, "HEAVY_STRIKE": 2, "PINCER": 2, "MOBILIZE": 4, "MARCH": 3, "GALLOP": 3,
             "REPOSITION": 2, "ARROW_VOLLEY": 3, "CAVALRY_CHARGE": 2, "FORTIFY": 3},
    "card_ap": {"ASSAULT": 1, "HEAVY_STRIKE": 2, "PINCER": 2, "MOBILIZE": 1, "MARCH": 1, "GALLOP": 1,
                "REPOSITION": 1, "ARROW_VOLLEY": 2, "CAVALRY_CHARGE": 1, "FORTIFY": 1},
    # generic (通用) mode of VOLLEY/CHARGE: 'basic_attack' (v1.1) or 'tactical_conversion' (v1.2)
    "volley_charge_generic": "basic_attack",
    "tactical_conversion": dict(enabled=False, ap=0, per_turn=0),
    "turn": dict(initial_hand=4, draw=2, first_turn_draw=2, ap=2, first_turn_ap=1, hand_limit=6, seconds=30),
    "draw": dict(no_progress=20, max_turns=60, progress_mode="hpOnly"),
    "afk": dict(consecutive_afk_timeouts=None),
}

_V12 = deepcopy(_V11)
_V12.update(version="v1.2-baseline")
_V12["units"]["KING"]["hp"] = 4
_V12["deck"].update(MOBILIZE=3, REPOSITION=3)
_V12["card_ap"].update(PINCER=1, ARROW_VOLLEY=1)
_V12["volley_charge_generic"] = "tactical_conversion"
_V12["tactical_conversion"] = dict(enabled=True, ap=0, per_turn=1)
_V12["afk"] = dict(consecutive_afk_timeouts=3)

_V10 = deepcopy(_V11)
_V10.update(version="v1.0-original")
_V10["movement"] = dict(
    KING="orth_step", INFANTRY="orth_step", ARCHER="orth_step", CAVALRY_BASIC="orth_line1",
    CAVALRY_NORMAL="orth_path3_turning", GALLOP="orth_path3_turning", REPOSITION="orth_step",
)
_V10["note"] = "Movement-only comparison ruleset; cards/units otherwise as v1.1-original."

RULESETS = {r["version"]: r for r in (_V10, _V11, _V12)}
BASELINE = "v1.2-baseline"
CONTROL = "v1.1-original"


def get(version: str) -> dict:
    return deepcopy(RULESETS[version])


def deck_list(rs: dict):
    return [c for c in CARD_IDS for _ in range(rs["deck"][c])]
