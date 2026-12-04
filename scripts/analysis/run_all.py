"""Run every Phase 0 analysis script in order."""
import runpy
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
SCRIPTS = ["army_composition", "movement_reachability", "archer_parity", "cavalry_rush",
           "card_efficiency", "deck_probability"]

if __name__ == "__main__":
    for name in SCRIPTS:
        t = time.time()
        print(f"=== {name} ===", flush=True)
        runpy.run_path(str(HERE / f"{name}.py"), run_name="__main__")
        print(f"--- {name} done in {time.time() - t:.1f}s\n", flush=True)
