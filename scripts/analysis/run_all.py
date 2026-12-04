"""Run every Phase 0 analysis script.

  python3 scripts/analysis/run_all.py          # quick mode (PR CI, ~2.5 min)
  python3 scripts/analysis/run_all.py --full   # + two-attacker cavalry searches (~6 min)

Each script writes output/<ruleset-version>/... or output/comparison/... so
reports of different rulesets never overwrite each other.
Exit code is non-zero if any script raises.
"""
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import archer_parity  # noqa: E402
import army_composition  # noqa: E402
import card_efficiency  # noqa: E402
import cavalry_rush  # noqa: E402
import deck_probability  # noqa: E402
import movement_reachability  # noqa: E402
import rulesets  # noqa: E402

VERSIONS = [rulesets.CONTROL, rulesets.BASELINE]


def main(full: bool):
    steps = [
        ("army_composition", lambda: [army_composition.main(v) for v in VERSIONS]),
        ("movement_reachability", movement_reachability.main),
        ("archer_parity", archer_parity.main),
        ("cavalry_rush", lambda: cavalry_rush.main(VERSIONS)),
        ("card_efficiency", lambda: [card_efficiency.main(v) for v in VERSIONS]),
        ("deck_probability", lambda: [deck_probability.main(v) for v in VERSIONS]),
    ]
    if full:
        steps.append(("cavalry_rush --full", lambda: cavalry_rush.main(VERSIONS, full=True)))
    for name, fn in steps:
        t = time.time()
        print(f"=== {name} ===", flush=True)
        fn()
        print(f"--- {name} done in {time.time() - t:.1f}s", flush=True)


if __name__ == "__main__":
    main("--full" in sys.argv)
