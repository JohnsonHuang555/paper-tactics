"""Paper Tactics Phase 0 — shared board / movement helpers for analysis scripts.

Pure standard library. All randomness goes through random.Random(seed).
Coordinates: x 0..6, y 0..6. Player A deploys y in {0,1} (king row y=0);
Player B deploys y in {5,6} (king row y=6).
"""
from __future__ import annotations

import json
import os
from collections import deque

W = H = 7
DIRS4 = [(1, 0), (-1, 0), (0, 1), (0, -1)]
DIAG = [(1, 1), (1, -1), (-1, 1), (-1, -1)]
DIRS8 = DIRS4 + DIAG
CELLS = [(x, y) for y in range(H) for x in range(W)]

OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "output")


def inb(x: int, y: int) -> bool:
    return 0 <= x < W and 0 <= y < H


def manhattan(a, b) -> int:
    return abs(a[0] - b[0]) + abs(a[1] - b[1])


def chebyshev(a, b) -> int:
    return max(abs(a[0] - b[0]), abs(a[1] - b[1]))


def zoc_cells(enemy_infantry) -> set:
    """Cells orthogonally adjacent to enemy infantry (Zone of Control)."""
    z = set()
    for (x, y) in enemy_infantry:
        for dx, dy in DIRS4:
            if inb(x + dx, y + dy):
                z.add((x + dx, y + dy))
    return z


def step_moves(pos, dirs, occ=frozenset()):
    x, y = pos
    out = []
    for dx, dy in dirs:
        n = (x + dx, y + dy)
        if inb(*n) and n not in occ:
            out.append(n)
    return out


def line_moves(pos, max_d, occ=frozenset(), zoc=frozenset()):
    """Straight orthogonal move 1..max_d, no turning, no passing pieces,
    stops immediately on entering a ZOC cell (leaving the start cell is allowed)."""
    x, y = pos
    out = []
    for dx, dy in DIRS4:
        for k in range(1, max_d + 1):
            n = (x + dx * k, y + dy * k)
            if not inb(*n) or n in occ:
                break
            out.append(n)
            if n in zoc:
                break
    return out


def manhattan_bfs_moves(pos, max_d, occ=frozenset()):
    """v1.0 assumption: move up to max_d orthogonal steps WITH turning (path BFS)."""
    seen = {pos: 0}
    q = deque([pos])
    while q:
        c = q.popleft()
        if seen[c] == max_d:
            continue
        for n in step_moves(c, DIRS4, occ):
            if n not in seen:
                seen[n] = seen[c] + 1
                q.append(n)
    return [c for c in seen if c != pos]


# Movement profiles: name -> function(pos, occ, zoc) -> list of destinations
PROFILES = {
    # v1.1 differentiated movement
    "king": lambda p, o=frozenset(), z=frozenset(): step_moves(p, DIRS8, o),
    "infantry": lambda p, o=frozenset(), z=frozenset(): step_moves(p, DIRS4, o),
    "archer": lambda p, o=frozenset(), z=frozenset(): step_moves(p, DIAG, o),
    "archer_reposition": lambda p, o=frozenset(), z=frozenset(): step_moves(p, DIRS8, o),
    "cavalry_basic": lambda p, o=frozenset(), z=frozenset(): line_moves(p, 1, o, z),
    "cavalry_normal": lambda p, o=frozenset(), z=frozenset(): line_moves(p, 3, o, z),
    "cavalry_gallop": lambda p, o=frozenset(), z=frozenset(): line_moves(p, 4, o, z),
    # v1.0 (ASSUMPTION — see BALANCE_ANALYSIS.md §2.1): single Manhattan rule for everyone
    "v10_basic": lambda p, o=frozenset(), z=frozenset(): step_moves(p, DIRS4, o),
    "v10_cavalry_card": lambda p, o=frozenset(), z=frozenset(): manhattan_bfs_moves(p, 3, o),
    # name aliases used by rulesets.py movement tables
    "orth_step": lambda p, o=frozenset(), z=frozenset(): step_moves(p, DIRS4, o),
    "diag_step": lambda p, o=frozenset(), z=frozenset(): step_moves(p, DIAG, o),
    "eight_step": lambda p, o=frozenset(), z=frozenset(): step_moves(p, DIRS8, o),
    "orth_line1": lambda p, o=frozenset(), z=frozenset(): line_moves(p, 1, o, z),
    "orth_line3": lambda p, o=frozenset(), z=frozenset(): line_moves(p, 3, o, z),
    "orth_line4": lambda p, o=frozenset(), z=frozenset(): line_moves(p, 4, o, z),
    "orth_path3_turning": lambda p, o=frozenset(), z=frozenset(): manhattan_bfs_moves(p, 3, o),
}


def turns_reach(start, profile, occ=frozenset(), zoc=frozenset(), max_turns=30):
    """Min number of own turns (one move per unit per turn) to reach each cell."""
    f = PROFILES[profile]
    dist = {start: 0}
    q = deque([start])
    while q:
        c = q.popleft()
        if dist[c] >= max_turns:
            continue
        for n in f(c, occ, zoc):
            if n not in dist:
                dist[n] = dist[c] + 1
                q.append(n)
    return dist


def save(subdir: str, name: str, data) -> str:
    """Write output/<subdir>/<name>. subdir = ruleset version or 'comparison'."""
    d = os.path.join(OUT_DIR, subdir)
    os.makedirs(d, exist_ok=True)
    path = os.path.join(d, name)
    with open(path, "w", encoding="utf-8") as fh:
        if name.endswith(".json"):
            json.dump(data, fh, ensure_ascii=False, indent=2)
        else:
            fh.write(data)
    return path


def header(title: str, version: str, assumptions=()) -> list:
    """Standard Markdown header: every report states ruleset + premises."""
    lines = [f"# {title}", "", f"- **Ruleset**: `{version}`", "- **Generator**: `scripts/analysis/` (Python stdlib, deterministic)"]
    for a in assumptions:
        lines.append(f"- **前提**: {a}")
    lines.append("")
    return lines
