#!/usr/bin/env python3
"""Phase 1D.1a smoke manifest / baseline extraction.

Usage: ai_smoke_manifest.py RESULTS.json OUT.json [--with-results]

Writes the reproducible match list of one `npm run smoke:experiment` run:
match id, group, match seed, agent seed (seat i uses createAgentRandomState(agentSeed, i)),
strategies, full deployment policies, first seat, ruleset / engine / AI policy
versions and the per-strategy configs (weights, card preference, search budget).
With --with-results each entry also keeps the outcome (status, result,
player turns, decisions) — that file is the frozen baseline for
match-by-match comparison. Pure standard library; deterministic output.
"""
import json
import sys

ENTRY_KEYS = ("matchId", "group", "matchSeed", "agentSeed", "strategies", "deployments", "firstSeat")
RESULT_KEYS = ("status", "result", "playerTurns", "decisions")


def build(doc, with_results):
    matches = []
    first = {}
    for i, m in enumerate(doc["matches"]):
        e = {"caseIndex": i, **{k: m[k] for k in ENTRY_KEYS}}
        # matchId is NOT unique: both seat orders of a pair share a seed, and the
        # PR #5 matrix lists each mirror pair (X vs X) twice with identical inputs.
        key = (m["matchId"], tuple(m["strategies"]), m["group"])
        e["duplicateOf"] = first.get(key)
        first.setdefault(key, i)
        if with_results:
            e.update({k: m[k] for k in RESULT_KEYS})
        matches.append(e)
    return {
        "note": "Engineering Smoke Test — Not Balance Evidence.",
        "manifest": doc["manifest"],
        "experiment": doc["experiment"],
        "aiPolicyVersion": doc["aiPolicyVersion"],
        "rulesetVersion": doc["rulesetVersion"],
        "engineVersion": doc["engineVersion"],
        "agentSeedRule": "seat i: createAgentRandomState(agentSeed, i)",
        "maxOperations": 2000,
        "strategyConfigs": doc["strategyConfigs"],
        "pairing": "compare runs by caseIndex (matchId is not unique)",
        "duplicateCases": sum(1 for e in matches if e["duplicateOf"] is not None),
        "matches": matches,
    }


def main(argv):
    if len(argv) < 3:
        print(__doc__)
        return 2
    with open(argv[1], encoding="utf-8") as f:
        doc = json.load(f)
    out = build(doc, "--with-results" in argv[3:])
    with open(argv[2], "w", encoding="utf-8") as f:
        json.dump(out, f, indent=1, sort_keys=True)
        f.write("\n")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
