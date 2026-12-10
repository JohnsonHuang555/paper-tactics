# Pilot C — Experimental Ruleset Compatibility (Engineering Pilot — Not Formal Balance Evidence)

> **Engineering Pilot — Not Formal Balance Evidence.**

- Experiment `pilot-c-ruleset-compat`; manifest `481472b6def6d439…`; config `3dfd22a89766872e…`
- Engine phase-1c, random v2, AI policy 1D.1b; rulesets v1.2-baseline (`99f6272568ee…`), exp-a-king-hp-3 (`25c1638512d9…`), exp-c-charge-ap-2 (`4b3ada63256a…`)
- Cases: 72 of 72
- Search budget: 10000 decisions checked, 0 exhaustions (normal), **0 violations**; max generated 0, max dry-runs 0

**Definitions.** Decisive Win Rate = W / (W + L). Match Score Rate = (W + 0.5·D) / Completed. Draw Rate = D / Completed. 95 % Wilson intervals. One case = one game with its own seeds. Within a ruleset cases are independent samples (Wilson CIs assume this). Ruleset variants of the same slot share seeds (CRN, pairId): they are PAIRED, so figures are never pooled across rulesets. Mirror cases are excluded from per-formation / per-strategy win rates and reported as seat / first-player statistics.

## Ruleset exp-a-king-hp-3

| Metric | Value |
|---|---:|
| Attempted / Completed / Failed | 24 / 24 / 0 |
| Completion rate | 100.0% |
| Decisive / Draws | 18 / 6 |
| Draw rate (95 % CI) | 25.0% [12.0%, 44.9%] |
| First-player decisive win rate (CI) | 50.0% [29.0%, 71.0%] |
| Seat 0 decisive win rate (CI) | 44.4% [24.6%, 66.3%] |
| Turns mean / median / P95 | 31.67 / 30 / 60 |
| AP utilization (AP conserved) | 77.7% (yes) |
| First HP damage turn mean / median (no damage) | 4.29 / 3 (0) |
| Result reasons | KING_KILLED 16, BASE_CAPTURED 2, DRAW_NO_PROGRESS 4, DRAW_TURN_LIMIT 2 |
| Failure statuses | none |

### Formations (mirror matches excluded)

| Id | Matches | W | L | D | Decisive win rate (CI) | Match score rate | Draw rate | KK / BC wins | Avg turns | AP util | Mirrors |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| F01 | 8 | 3 | 3 | 2 | 50.0% [18.8%, 81.2%] | 50.0% | 25.0% | 2 / 1 | 27.88 | 73.8% | 4 |
| F03 | 8 | 2 | 2 | 4 | 50.0% [15.0%, 85.0%] | 50.0% | 50.0% | 2 / 0 | 37.13 | 79.1% | 4 |
| F04 | 8 | 3 | 3 | 2 | 50.0% [18.8%, 81.2%] | 50.0% | 25.0% | 3 / 0 | 26.75 | 80.2% | 4 |

### Matchup matrix (one row per unordered pair; mirrors show seat / first-player figures only)

| A | B | n | A W-L-D | A decisive win rate (CI) | Draw rate (CI) | 1st-player dec. WR | Avg turns |
|---|---:|---:|---:|---:|---:|---:|---:|
| F01/BALANCED | F01/BALANCED (mirror) | 4 | — (1 D) | — | 25.0% [4.6%, 69.9%] | 66.7% | 30.25 |
| F01/BALANCED | F03/BALANCED | 4 | 1-1-2 | 50.0% [9.5%, 90.5%] | 50.0% [15.0%, 85.0%] | 100.0% | 38.25 |
| F01/BALANCED | F04/BALANCED | 4 | 2-2-0 | 50.0% [15.0%, 85.0%] | 0.0% [0.0%, 49.0%] | 50.0% | 17.50 |
| F03/BALANCED | F03/BALANCED (mirror) | 4 | — (1 D) | — | 25.0% [4.6%, 69.9%] | 33.3% | 45.25 |
| F03/BALANCED | F04/BALANCED | 4 | 1-1-2 | 50.0% [9.5%, 90.5%] | 50.0% [15.0%, 85.0%] | 50.0% | 36 |
| F04/BALANCED | F04/BALANCED (mirror) | 4 | — (0 D) | — | 0.0% [0.0%, 49.0%] | 25.0% | 22.75 |

### Draw diagnostics

Signals are non-exclusive heuristics; their sum is NOT a draw count and a signal is not a proven cause.

| Item | Value |
|---|---:|
| Draws / completed | 6 / 24 (25.0%) |
| Draw reasons | DRAW_NO_PROGRESS 4, DRAW_TURN_LIMIT 2 |
| AP utilization in draws / decisive | 61.6% / 88.4% |
| Signals (non-exclusive) | AP_UNDERUTILIZATION 4, REPETITIVE_BOARD 6, DEFENSIVE_DEADLOCK 6, LACK_OF_OFFENSIVE_MOBILITY 1, POLICY_PASSIVITY 3 |
| Classification | MULTIPLE_FACTORS 6 |

### Card usage (both seats; opportunity unit = decision × card instance with ≥ 1 legal play)

| Card | Drawn | Played (excl / gen) | Converted | Discarded | Excl. opportunities | HP dmg | Kills | Imm. wins |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| ARROW_VOLLEY | 187 | 5 (5 / 0) | 105 | 62 | 228 | 12 | 3 | 0 |
| ASSAULT | 333 | 116 (116 / 0) | 0 | 68 | 790 | 246 | 48 | 4 |
| CAVALRY_CHARGE | 125 | 50 (50 / 0) | 51 | 8 | 324 | 67 | 26 | 2 |
| FORTIFY | 199 | 154 (13 / 141) | 0 | 38 | 175 | 0 | 0 | 0 |
| GALLOP | 198 | 33 (28 / 5) | 0 | 153 | 497 | 0 | 0 | 0 |
| HEAVY_STRIKE | 131 | 41 (41 / 0) | 0 | 81 | 68 | 115 | 41 | 4 |
| MARCH | 189 | 39 (17 / 22) | 0 | 122 | 829 | 0 | 0 | 1 |
| MOBILIZE | 198 | 22 (22 / 0) | 0 | 163 | 735 | 0 | 0 | 0 |
| PINCER | 106 | 9 (9 / 0) | 0 | 37 | 78 | 20 | 5 | 0 |
| REPOSITION | 202 | 91 (54 / 37) | 0 | 108 | 312 | 0 | 0 | 0 |

## Ruleset exp-c-charge-ap-2

| Metric | Value |
|---|---:|
| Attempted / Completed / Failed | 24 / 24 / 0 |
| Completion rate | 100.0% |
| Decisive / Draws | 12 / 12 |
| Draw rate (95 % CI) | 50.0% [31.4%, 68.6%] |
| First-player decisive win rate (CI) | 50.0% [25.4%, 74.6%] |
| Seat 0 decisive win rate (CI) | 58.3% [32.0%, 80.7%] |
| Turns mean / median / P95 | 37.42 / 37 / 60 |
| AP utilization (AP conserved) | 69.2% (yes) |
| First HP damage turn mean / median (no damage) | 4.13 / 3 (0) |
| Result reasons | KING_KILLED 11, DRAW_NO_PROGRESS 9, DRAW_TURN_LIMIT 3, BASE_CAPTURED 1 |
| Failure statuses | none |

### Formations (mirror matches excluded)

| Id | Matches | W | L | D | Decisive win rate (CI) | Match score rate | Draw rate | KK / BC wins | Avg turns | AP util | Mirrors |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| F01 | 8 | 2 | 3 | 3 | 40.0% [11.8%, 76.9%] | 43.8% | 37.5% | 1 / 1 | 31.63 | 67.4% | 4 |
| F03 | 8 | 3 | 3 | 2 | 50.0% [18.8%, 81.2%] | 50.0% | 25.0% | 3 / 0 | 30.38 | 69.2% | 4 |
| F04 | 8 | 3 | 2 | 3 | 60.0% [23.1%, 88.2%] | 56.3% | 37.5% | 3 / 0 | 31 | 71.2% | 4 |

### Matchup matrix (one row per unordered pair; mirrors show seat / first-player figures only)

| A | B | n | A W-L-D | A decisive win rate (CI) | Draw rate (CI) | 1st-player dec. WR | Avg turns |
|---|---:|---:|---:|---:|---:|---:|---:|
| F01/BALANCED | F01/BALANCED (mirror) | 4 | — (3 D) | — | 75.0% [30.1%, 95.4%] | 100.0% | 45.75 |
| F01/BALANCED | F03/BALANCED | 4 | 1-2-1 | 33.3% [6.1%, 79.2%] | 25.0% [4.6%, 69.9%] | 100.0% | 31 |
| F01/BALANCED | F04/BALANCED | 4 | 1-1-2 | 50.0% [9.5%, 90.5%] | 50.0% [15.0%, 85.0%] | 0.0% | 32.25 |
| F03/BALANCED | F03/BALANCED (mirror) | 4 | — (3 D) | — | 75.0% [30.1%, 95.4%] | 0.0% | 45.75 |
| F03/BALANCED | F04/BALANCED | 4 | 1-2-1 | 33.3% [6.1%, 79.2%] | 25.0% [4.6%, 69.9%] | 33.3% | 29.75 |
| F04/BALANCED | F04/BALANCED (mirror) | 4 | — (2 D) | — | 50.0% [15.0%, 85.0%] | 50.0% | 40 |

### Draw diagnostics

Signals are non-exclusive heuristics; their sum is NOT a draw count and a signal is not a proven cause.

| Item | Value |
|---|---:|
| Draws / completed | 12 / 24 (50.0%) |
| Draw reasons | DRAW_NO_PROGRESS 9, DRAW_TURN_LIMIT 3 |
| AP utilization in draws / decisive | 61.0% / 83.8% |
| Signals (non-exclusive) | AP_UNDERUTILIZATION 4, REPETITIVE_BOARD 11, DEFENSIVE_DEADLOCK 12, LACK_OF_OFFENSIVE_MOBILITY 6, POLICY_PASSIVITY 6 |
| Classification | MULTIPLE_FACTORS 11, DEFENSIVE_DEADLOCK 1 |

### Card usage (both seats; opportunity unit = decision × card instance with ≥ 1 legal play)

| Card | Drawn | Played (excl / gen) | Converted | Discarded | Excl. opportunities | HP dmg | Kills | Imm. wins |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| ARROW_VOLLEY | 224 | 3 (3 / 0) | 111 | 85 | 276 | 7 | 4 | 1 |
| ASSAULT | 367 | 132 (132 / 0) | 0 | 67 | 774 | 280 | 54 | 5 |
| CAVALRY_CHARGE | 157 | 27 (27 / 0) | 93 | 33 | 69 | 36 | 13 | 0 |
| FORTIFY | 245 | 200 (16 / 184) | 0 | 39 | 204 | 0 | 0 | 0 |
| GALLOP | 238 | 32 (30 / 2) | 0 | 192 | 600 | 0 | 0 | 0 |
| HEAVY_STRIKE | 155 | 42 (42 / 0) | 0 | 106 | 65 | 112 | 35 | 1 |
| MARCH | 214 | 40 (13 / 27) | 0 | 158 | 1005 | 0 | 0 | 0 |
| MOBILIZE | 239 | 29 (29 / 0) | 0 | 202 | 735 | 0 | 0 | 0 |
| PINCER | 116 | 7 (7 / 0) | 0 | 58 | 40 | 14 | 2 | 0 |
| REPOSITION | 237 | 88 (64 / 24) | 0 | 146 | 361 | 0 | 0 | 0 |

## Ruleset v1.2-baseline

| Metric | Value |
|---|---:|
| Attempted / Completed / Failed | 24 / 24 / 0 |
| Completion rate | 100.0% |
| Decisive / Draws | 10 / 14 |
| Draw rate (95 % CI) | 58.3% [38.8%, 75.5%] |
| First-player decisive win rate (CI) | 50.0% [23.7%, 76.3%] |
| Seat 0 decisive win rate (CI) | 50.0% [23.7%, 76.3%] |
| Turns mean / median / P95 | 42.42 / 42 / 60 |
| AP utilization (AP conserved) | 65.9% (yes) |
| First HP damage turn mean / median (no damage) | 4.13 / 3 (0) |
| Result reasons | DRAW_NO_PROGRESS 6, KING_KILLED 10, DRAW_TURN_LIMIT 8 |
| Failure statuses | none |

### Formations (mirror matches excluded)

| Id | Matches | W | L | D | Decisive win rate (CI) | Match score rate | Draw rate | KK / BC wins | Avg turns | AP util | Mirrors |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| F01 | 8 | 3 | 1 | 4 | 75.0% [30.1%, 95.4%] | 62.5% | 50.0% | 3 / 0 | 36.63 | 66.4% | 4 |
| F03 | 8 | 0 | 2 | 6 | 0.0% [0.0%, 65.8%] | 37.5% | 75.0% | 0 / 0 | 45.88 | 63.8% | 4 |
| F04 | 8 | 3 | 3 | 2 | 50.0% [18.8%, 81.2%] | 50.0% | 25.0% | 3 / 0 | 32 | 68.1% | 4 |

### Matchup matrix (one row per unordered pair; mirrors show seat / first-player figures only)

| A | B | n | A W-L-D | A decisive win rate (CI) | Draw rate (CI) | 1st-player dec. WR | Avg turns |
|---|---:|---:|---:|---:|---:|---:|---:|
| F01/BALANCED | F01/BALANCED (mirror) | 4 | — (2 D) | — | 50.0% [15.0%, 85.0%] | 100.0% | 37.25 |
| F01/BALANCED | F03/BALANCED | 4 | 0-0-4 | — — | 100.0% [51.0%, 100.0%] | — | 50.50 |
| F01/BALANCED | F04/BALANCED | 4 | 3-1-0 | 75.0% [30.1%, 95.4%] | 0.0% [0.0%, 49.0%] | 25.0% | 22.75 |
| F03/BALANCED | F03/BALANCED (mirror) | 4 | — (4 D) | — | 100.0% [51.0%, 100.0%] | — | 60 |
| F03/BALANCED | F04/BALANCED | 4 | 0-2-2 | 0.0% [0.0%, 65.8%] | 50.0% [15.0%, 85.0%] | 50.0% | 41.25 |
| F04/BALANCED | F04/BALANCED (mirror) | 4 | — (2 D) | — | 50.0% [15.0%, 85.0%] | 50.0% | 42.75 |

### Draw diagnostics

Signals are non-exclusive heuristics; their sum is NOT a draw count and a signal is not a proven cause.

| Item | Value |
|---|---:|
| Draws / completed | 14 / 24 (58.3%) |
| Draw reasons | DRAW_NO_PROGRESS 6, DRAW_TURN_LIMIT 8 |
| AP utilization in draws / decisive | 60.7% / 81.2% |
| Signals (non-exclusive) | AP_UNDERUTILIZATION 8, REPETITIVE_BOARD 13, DEFENSIVE_DEADLOCK 14, POLICY_PASSIVITY 9, LACK_OF_OFFENSIVE_MOBILITY 7 |
| Classification | MULTIPLE_FACTORS 14 |

### Card usage (both seats; opportunity unit = decision × card instance with ≥ 1 legal play)

| Card | Drawn | Played (excl / gen) | Converted | Discarded | Excl. opportunities | HP dmg | Kills | Imm. wins |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| ARROW_VOLLEY | 256 | 5 (5 / 0) | 143 | 88 | 261 | 13 | 6 | 0 |
| ASSAULT | 394 | 144 (144 / 0) | 0 | 92 | 790 | 305 | 62 | 5 |
| CAVALRY_CHARGE | 159 | 53 (53 / 0) | 85 | 11 | 467 | 72 | 24 | 0 |
| FORTIFY | 271 | 231 (17 / 214) | 0 | 35 | 196 | 0 | 0 | 0 |
| GALLOP | 274 | 27 (23 / 4) | 0 | 238 | 552 | 0 | 0 | 0 |
| HEAVY_STRIKE | 174 | 42 (42 / 0) | 0 | 118 | 67 | 113 | 36 | 1 |
| MARCH | 247 | 38 (16 / 22) | 0 | 184 | 992 | 0 | 0 | 0 |
| MOBILIZE | 272 | 27 (27 / 0) | 0 | 236 | 908 | 0 | 0 | 0 |
| PINCER | 137 | 7 (7 / 0) | 0 | 82 | 53 | 15 | 4 | 0 |
| REPOSITION | 272 | 90 (54 / 36) | 0 | 179 | 368 | 0 | 0 | 0 |

## Ruleset comparison (CRN-paired: same seeds per slot; do not pool)

| Ruleset | Completed | Draw rate (CI) | 1st-player dec. WR | Avg turns | AP util |
|---|---:|---:|---:|---:|---:|
| exp-a-king-hp-3 | 24 | 25.0% [12.0%, 44.9%] | 50.0% | 31.67 | 77.7% |
| exp-c-charge-ap-2 | 24 | 50.0% [31.4%, 68.6%] | 50.0% | 37.42 | 69.2% |
| v1.2-baseline | 24 | 58.3% [38.8%, 75.5%] | 50.0% | 42.42 | 65.9% |

## Failures

None.

_Manifest: 72 cases, 72 unique inputs, 0 duplicates, 36 mirror cases; first seat 0/1 = 36/36._

_Results digest: `47458e960a6d568f5b219a4eef3dea841ea7892d643cdd528aaf84379bdee3a1`_
