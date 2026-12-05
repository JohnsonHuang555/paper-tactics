# Pilot A — Formation Matrix (Engineering Pilot — Not Formal Balance Evidence)

> **Engineering Pilot — Not Formal Balance Evidence.**

- Experiment `pilot-a-formation-144`; manifest `8a9a1d9d2cd374e2…`; config `451eceb68f313a9a…`
- Engine phase-1c, random v2, AI policy 1D.1b; rulesets v1.2-baseline (`99f6272568ee…`)
- Cases: 144 of 144
- Search budget: 20642 decisions checked, 0 exhaustions (normal), **0 violations**; max generated 0, max dry-runs 0

**Definitions.** Decisive Win Rate = W / (W + L). Match Score Rate = (W + 0.5·D) / Completed. Draw Rate = D / Completed. 95 % Wilson intervals. One case = one game with its own seeds. Within a ruleset cases are independent samples (Wilson CIs assume this). Ruleset variants of the same slot share seeds (CRN, pairId): they are PAIRED, so figures are never pooled across rulesets. Mirror cases are excluded from per-formation / per-strategy win rates and reported as seat / first-player statistics.

## Ruleset v1.2-baseline

| Metric | Value |
|---|---:|
| Attempted / Completed / Failed | 144 / 144 / 0 |
| Completion rate | 100.0% |
| Decisive / Draws | 73 / 71 |
| Draw rate (95 % CI) | 49.3% [41.3%, 57.4%] |
| First-player decisive win rate (CI) | 45.2% [34.3%, 56.6%] |
| Seat 0 decisive win rate (CI) | 47.9% [36.9%, 59.2%] |
| Turns mean / median / P95 | 37.75 / 36 / 60 |
| AP utilization (AP conserved) | 71.0% (yes) |
| First HP damage turn mean / median (no damage) | 4.60 / 4 (0) |
| Result reasons | DRAW_NO_PROGRESS 53, KING_KILLED 68, DRAW_TURN_LIMIT 18, BASE_CAPTURED 5 |
| Failure statuses | none |

### Formations (mirror matches excluded)

| Id | Matches | W | L | D | Decisive win rate (CI) | Match score rate | Draw rate | KK / BC wins | Avg turns | AP util | Mirrors |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| F01 | 28 | 10 | 6 | 12 | 62.5% [38.6%, 81.5%] | 57.1% | 42.9% | 10 / 0 | 39.14 | 69.7% | 4 |
| F02 | 28 | 2 | 10 | 16 | 16.7% [4.7%, 44.8%] | 35.7% | 57.1% | 1 / 1 | 41.61 | 69.4% | 4 |
| F03 | 28 | 8 | 4 | 16 | 66.7% [39.1%, 86.2%] | 57.1% | 57.1% | 7 / 1 | 39.57 | 71.4% | 4 |
| F04 | 28 | 9 | 7 | 12 | 56.3% [33.2%, 76.9%] | 53.6% | 42.9% | 9 / 0 | 36.39 | 68.6% | 4 |
| F05 | 28 | 3 | 15 | 10 | 16.7% [5.8%, 39.2%] | 28.6% | 35.7% | 2 / 1 | 31.36 | 65.9% | 4 |
| F06 | 28 | 21 | 1 | 6 | 95.5% [78.2%, 99.2%] | 85.7% | 21.4% | 19 / 2 | 30.36 | 77.7% | 4 |
| F07 | 28 | 0 | 13 | 15 | 0.0% [0.0%, 22.8%] | 26.8% | 53.6% | 0 / 0 | 37.79 | 74.7% | 4 |
| F08 | 28 | 9 | 6 | 13 | 60.0% [35.7%, 80.2%] | 55.4% | 46.4% | 9 / 0 | 37 | 71.1% | 4 |

### Matchup matrix (one row per unordered pair; mirrors show seat / first-player figures only)

| A | B | n | A W-L-D | A decisive win rate (CI) | Draw rate (CI) | 1st-player dec. WR | Avg turns |
|---|---:|---:|---:|---:|---:|---:|---:|
| F01/BALANCED | F01/BALANCED (mirror) | 4 | — (2 D) | — | 50.0% [15.0%, 85.0%] | 50.0% | 32.75 |
| F01/BALANCED | F02/BALANCED | 4 | 1-0-3 | 100.0% [20.7%, 100.0%] | 75.0% [30.1%, 95.4%] | 0.0% | 41.25 |
| F01/BALANCED | F03/BALANCED | 4 | 1-1-2 | 50.0% [9.5%, 90.5%] | 50.0% [15.0%, 85.0%] | 50.0% | 35.75 |
| F01/BALANCED | F04/BALANCED | 4 | 2-2-0 | 50.0% [15.0%, 85.0%] | 0.0% [0.0%, 49.0%] | 100.0% | 31.50 |
| F01/BALANCED | F05/BALANCED | 4 | 2-0-2 | 100.0% [34.2%, 100.0%] | 50.0% [15.0%, 85.0%] | 0.0% | 43.75 |
| F01/BALANCED | F06/BALANCED | 4 | 0-2-2 | 0.0% [0.0%, 65.8%] | 50.0% [15.0%, 85.0%] | 50.0% | 43.25 |
| F01/BALANCED | F07/BALANCED | 4 | 4-0-0 | 100.0% [51.0%, 100.0%] | 0.0% [0.0%, 49.0%] | 50.0% | 32 |
| F01/BALANCED | F08/BALANCED | 4 | 0-1-3 | 0.0% [0.0%, 79.3%] | 75.0% [30.1%, 95.4%] | 0.0% | 46.50 |
| F02/BALANCED | F02/BALANCED (mirror) | 4 | — (3 D) | — | 75.0% [30.1%, 95.4%] | 0.0% | 41.25 |
| F02/BALANCED | F03/BALANCED | 4 | 0-1-3 | 0.0% [0.0%, 79.3%] | 75.0% [30.1%, 95.4%] | 100.0% | 48.75 |
| F02/BALANCED | F04/BALANCED | 4 | 0-1-3 | 0.0% [0.0%, 79.3%] | 75.0% [30.1%, 95.4%] | 0.0% | 44.75 |
| F02/BALANCED | F05/BALANCED | 4 | 2-1-1 | 66.7% [20.8%, 93.9%] | 25.0% [4.6%, 69.9%] | 33.3% | 29 |
| F02/BALANCED | F06/BALANCED | 4 | 0-4-0 | 0.0% [0.0%, 49.0%] | 0.0% [0.0%, 49.0%] | 50.0% | 29.50 |
| F02/BALANCED | F07/BALANCED | 4 | 0-0-4 | — — | 100.0% [51.0%, 100.0%] | — | 54 |
| F02/BALANCED | F08/BALANCED | 4 | 0-2-2 | 0.0% [0.0%, 65.8%] | 50.0% [15.0%, 85.0%] | 50.0% | 44 |
| F03/BALANCED | F03/BALANCED (mirror) | 4 | — (2 D) | — | 50.0% [15.0%, 85.0%] | 0.0% | 43 |
| F03/BALANCED | F04/BALANCED | 4 | 2-0-2 | 100.0% [34.2%, 100.0%] | 50.0% [15.0%, 85.0%] | 0.0% | 31.25 |
| F03/BALANCED | F05/BALANCED | 4 | 2-0-2 | 100.0% [34.2%, 100.0%] | 50.0% [15.0%, 85.0%] | 0.0% | 36.50 |
| F03/BALANCED | F06/BALANCED | 4 | 0-3-1 | 0.0% [0.0%, 56.1%] | 25.0% [4.6%, 69.9%] | 33.3% | 30.25 |
| F03/BALANCED | F07/BALANCED | 4 | 0-0-4 | — — | 100.0% [51.0%, 100.0%] | — | 55.75 |
| F03/BALANCED | F08/BALANCED | 4 | 2-0-2 | 100.0% [34.2%, 100.0%] | 50.0% [15.0%, 85.0%] | 100.0% | 38.75 |
| F04/BALANCED | F04/BALANCED (mirror) | 4 | — (3 D) | — | 75.0% [30.1%, 95.4%] | 100.0% | 40.50 |
| F04/BALANCED | F05/BALANCED | 4 | 4-0-0 | 100.0% [51.0%, 100.0%] | 0.0% [0.0%, 49.0%] | 50.0% | 25.50 |
| F04/BALANCED | F06/BALANCED | 4 | 1-1-2 | 50.0% [9.5%, 90.5%] | 50.0% [15.0%, 85.0%] | 0.0% | 36.75 |
| F04/BALANCED | F07/BALANCED | 4 | 1-0-3 | 100.0% [20.7%, 100.0%] | 75.0% [30.1%, 95.4%] | 0.0% | 44.50 |
| F04/BALANCED | F08/BALANCED | 4 | 0-2-2 | 0.0% [0.0%, 65.8%] | 50.0% [15.0%, 85.0%] | 0.0% | 40.50 |
| F05/BALANCED | F05/BALANCED (mirror) | 4 | — (2 D) | — | 50.0% [15.0%, 85.0%] | 100.0% | 37 |
| F05/BALANCED | F06/BALANCED | 4 | 0-4-0 | 0.0% [0.0%, 49.0%] | 0.0% [0.0%, 49.0%] | 50.0% | 21.50 |
| F05/BALANCED | F07/BALANCED | 4 | 2-0-2 | 100.0% [34.2%, 100.0%] | 50.0% [15.0%, 85.0%] | 50.0% | 30 |
| F05/BALANCED | F08/BALANCED | 4 | 0-1-3 | 0.0% [0.0%, 79.3%] | 75.0% [30.1%, 95.4%] | 100.0% | 33.25 |
| F06/BALANCED | F06/BALANCED (mirror) | 4 | — (1 D) | — | 25.0% [4.6%, 69.9%] | 33.3% | 29.25 |
| F06/BALANCED | F07/BALANCED | 4 | 3-0-1 | 100.0% [43.9%, 100.0%] | 25.0% [4.6%, 69.9%] | 66.7% | 21.75 |
| F06/BALANCED | F08/BALANCED | 4 | 4-0-0 | 100.0% [51.0%, 100.0%] | 0.0% [0.0%, 49.0%] | 50.0% | 29.50 |
| F07/BALANCED | F07/BALANCED (mirror) | 4 | — (4 D) | — | 100.0% [51.0%, 100.0%] | — | 60 |
| F07/BALANCED | F08/BALANCED | 4 | 0-3-1 | 0.0% [0.0%, 56.1%] | 25.0% [4.6%, 69.9%] | 66.7% | 26.50 |
| F08/BALANCED | F08/BALANCED (mirror) | 4 | — (4 D) | — | 100.0% [51.0%, 100.0%] | — | 49 |

### Draw diagnostics

Signals are non-exclusive heuristics; their sum is NOT a draw count and a signal is not a proven cause.

| Item | Value |
|---|---:|
| Draws / completed | 71 / 144 (49.3%) |
| Draw reasons | DRAW_NO_PROGRESS 53, DRAW_TURN_LIMIT 18 |
| AP utilization in draws / decisive | 64.9% / 82.4% |
| Signals (non-exclusive) | AP_UNDERUTILIZATION 24, REPETITIVE_BOARD 65, DEFENSIVE_DEADLOCK 71, POLICY_PASSIVITY 34, LACK_OF_OFFENSIVE_MOBILITY 24, EARLY_STAGNATION 1 |
| Classification | MULTIPLE_FACTORS 65, DEFENSIVE_DEADLOCK 6 |

### Card usage (both seats; opportunity unit = decision × card instance with ≥ 1 legal play)

| Card | Drawn | Played (excl / gen) | Converted | Discarded | Excl. opportunities | HP dmg | Kills | Imm. wins |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| ARROW_VOLLEY | 1357 | 22 (22 / 0) | 846 | 370 | 1230 | 62 | 14 | 1 |
| ASSAULT | 2252 | 678 (678 / 0) | 0 | 629 | 3649 | 1485 | 260 | 35 |
| CAVALRY_CHARGE | 893 | 312 (312 / 0) | 417 | 65 | 1890 | 431 | 170 | 4 |
| FORTIFY | 1479 | 1278 (118 / 1160) | 0 | 171 | 1635 | 0 | 0 | 0 |
| GALLOP | 1404 | 141 (104 / 37) | 0 | 1216 | 3514 | 0 | 0 | 1 |
| HEAVY_STRIKE | 967 | 218 (218 / 0) | 0 | 689 | 336 | 630 | 199 | 7 |
| MARCH | 1307 | 279 (163 / 116) | 0 | 863 | 8482 | 0 | 0 | 0 |
| MOBILIZE | 1443 | 112 (112 / 0) | 0 | 1278 | 4647 | 0 | 0 | 1 |
| PINCER | 736 | 42 (42 / 0) | 0 | 412 | 238 | 99 | 19 | 0 |
| REPOSITION | 1449 | 414 (304 / 110) | 0 | 1016 | 1671 | 0 | 0 | 0 |

## Failures

None.

_Manifest: 144 cases, 144 unique inputs, 0 duplicates, 32 mirror cases; first seat 0/1 = 72/72._

_Results digest: `4b50b375a1496d4daa51cd7a3e560e912a1f9dc144677026f60ad521317d160a`_
