# Pilot B — Strategy Matrix (Engineering Pilot — Not Formal Balance Evidence)

> **Engineering Pilot — Not Formal Balance Evidence.**

- Experiment `pilot-b-strategy-84`; manifest `f31cb395eb5a5fee…`; config `2355fe9dc1c910b7…`
- Engine phase-1c, random v2, AI policy 1D.1b; rulesets v1.2-baseline (`99f6272568ee…`)
- Cases: 84 of 84
- Search budget: 11068 decisions checked, 221 exhaustions (normal), **0 violations**; max generated 8192, max dry-runs 8138

**Definitions.** Decisive Win Rate = W / (W + L). Match Score Rate = (W + 0.5·D) / Completed. Draw Rate = D / Completed. 95 % Wilson intervals. One case = one game with its own seeds. Within a ruleset cases are independent samples (Wilson CIs assume this). Ruleset variants of the same slot share seeds (CRN, pairId): they are PAIRED, so figures are never pooled across rulesets. Mirror cases are excluded from per-formation / per-strategy win rates and reported as seat / first-player statistics.

## Ruleset v1.2-baseline

| Metric | Value |
|---|---:|
| Attempted / Completed / Failed | 84 / 84 / 0 |
| Completion rate | 100.0% |
| Decisive / Draws | 51 / 33 |
| Draw rate (95 % CI) | 39.3% [29.5%, 50.0%] |
| First-player decisive win rate (CI) | 49.0% [35.9%, 62.3%] |
| Seat 0 decisive win rate (CI) | 56.9% [43.3%, 69.5%] |
| Turns mean / median / P95 | 33.86 / 32 / 60 |
| AP utilization (AP conserved) | 72.9% (yes) |
| First HP damage turn mean / median (no damage) | 4.07 / 3 (0) |
| Result reasons | DRAW_TURN_LIMIT 8, KING_KILLED 43, DRAW_NO_PROGRESS 25, BASE_CAPTURED 8 |
| Failure statuses | none |

### Strategy profiles (mirror matches excluded)

| Id | Matches | W | L | D | Decisive win rate (CI) | Match score rate | Draw rate | KK / BC wins | Avg turns | AP util | Mirrors |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| AGGRESSIVE | 20 | 14 | 2 | 4 | 87.5% [64.0%, 96.5%] | 80.0% | 20.0% | 12 / 2 | 25.90 | 86.8% | 4 |
| BALANCED | 20 | 5 | 4 | 11 | 55.6% [26.7%, 81.1%] | 52.5% | 55.0% | 4 / 1 | 38.95 | 68.0% | 4 |
| CAVALRY_RUSH | 20 | 8 | 5 | 7 | 61.5% [35.5%, 82.3%] | 57.5% | 35.0% | 5 / 3 | 32 | 73.8% | 4 |
| DEFENSIVE | 20 | 4 | 10 | 6 | 28.6% [11.7%, 54.6%] | 35.0% | 30.0% | 3 / 1 | 33.55 | 67.4% | 4 |
| RANDOM | 20 | 0 | 20 | 0 | 0.0% [0.0%, 16.1%] | 0.0% | 0.0% | 0 / 0 | 16.90 | 59.3% | 4 |
| TACTICAL | 20 | 10 | 0 | 10 | 100.0% [72.2%, 100.0%] | 75.0% | 50.0% | 9 / 1 | 37.70 | 82.9% | 4 |

### Matchup matrix (one row per unordered pair; mirrors show seat / first-player figures only)

| A | B | n | A W-L-D | A decisive win rate (CI) | Draw rate (CI) | 1st-player dec. WR | Avg turns |
|---|---:|---:|---:|---:|---:|---:|---:|
| F01/AGGRESSIVE | F01/AGGRESSIVE (mirror) | 4 | — (0 D) | — | 0.0% [0.0%, 49.0%] | 50.0% | 24 |
| F01/AGGRESSIVE | F01/BALANCED | 4 | 3-0-1 | 100.0% [43.9%, 100.0%] | 25.0% [4.6%, 69.9%] | 33.3% | 31.75 |
| F01/AGGRESSIVE | F01/CAVALRY_RUSH | 4 | 3-1-0 | 75.0% [30.1%, 95.4%] | 0.0% [0.0%, 49.0%] | 75.0% | 20.25 |
| F01/AGGRESSIVE | F01/DEFENSIVE | 4 | 4-0-0 | 100.0% [51.0%, 100.0%] | 0.0% [0.0%, 49.0%] | 50.0% | 21.50 |
| F01/AGGRESSIVE | F01/TACTICAL | 4 | 0-1-3 | 0.0% [0.0%, 79.3%] | 75.0% [30.1%, 95.4%] | 0.0% | 42.50 |
| F01/BALANCED | F01/BALANCED (mirror) | 4 | — (3 D) | — | 75.0% [30.1%, 95.4%] | 100.0% | 46.25 |
| F01/BALANCED | F01/TACTICAL | 4 | 0-1-3 | 0.0% [0.0%, 79.3%] | 75.0% [30.1%, 95.4%] | 0.0% | 47.75 |
| F01/CAVALRY_RUSH | F01/BALANCED | 4 | 0-0-4 | — — | 100.0% [51.0%, 100.0%] | — | 52 |
| F01/CAVALRY_RUSH | F01/CAVALRY_RUSH (mirror) | 4 | — (2 D) | — | 50.0% [15.0%, 85.0%] | 100.0% | 34.50 |
| F01/CAVALRY_RUSH | F01/TACTICAL | 4 | 0-2-2 | 0.0% [0.0%, 65.8%] | 50.0% [15.0%, 85.0%] | 0.0% | 37 |
| F01/DEFENSIVE | F01/BALANCED | 4 | 0-1-3 | 0.0% [0.0%, 79.3%] | 75.0% [30.1%, 95.4%] | 100.0% | 48.75 |
| F01/DEFENSIVE | F01/CAVALRY_RUSH | 4 | 0-3-1 | 0.0% [0.0%, 56.1%] | 25.0% [4.6%, 69.9%] | 33.3% | 31.75 |
| F01/DEFENSIVE | F01/DEFENSIVE (mirror) | 4 | — (4 D) | — | 100.0% [51.0%, 100.0%] | — | 48.75 |
| F01/DEFENSIVE | F01/TACTICAL | 4 | 0-2-2 | 0.0% [0.0%, 65.8%] | 50.0% [15.0%, 85.0%] | 0.0% | 44.75 |
| F01/RANDOM | F01/AGGRESSIVE | 4 | 0-4-0 | 0.0% [0.0%, 49.0%] | 0.0% [0.0%, 49.0%] | 50.0% | 13.50 |
| F01/RANDOM | F01/BALANCED | 4 | 0-4-0 | 0.0% [0.0%, 49.0%] | 0.0% [0.0%, 49.0%] | 50.0% | 14.50 |
| F01/RANDOM | F01/CAVALRY_RUSH | 4 | 0-4-0 | 0.0% [0.0%, 49.0%] | 0.0% [0.0%, 49.0%] | 50.0% | 19 |
| F01/RANDOM | F01/DEFENSIVE | 4 | 0-4-0 | 0.0% [0.0%, 49.0%] | 0.0% [0.0%, 49.0%] | 50.0% | 21 |
| F01/RANDOM | F01/RANDOM (mirror) | 4 | — (2 D) | — | 50.0% [15.0%, 85.0%] | 50.0% | 51.25 |
| F01/RANDOM | F01/TACTICAL | 4 | 0-4-0 | 0.0% [0.0%, 49.0%] | 0.0% [0.0%, 49.0%] | 50.0% | 16.50 |
| F01/TACTICAL | F01/TACTICAL (mirror) | 4 | — (3 D) | — | 75.0% [30.1%, 95.4%] | 100.0% | 43.75 |

### Draw diagnostics

Signals are non-exclusive heuristics; their sum is NOT a draw count and a signal is not a proven cause.

| Item | Value |
|---|---:|
| Draws / completed | 33 / 84 (39.3%) |
| Draw reasons | DRAW_TURN_LIMIT 8, DRAW_NO_PROGRESS 25 |
| AP utilization in draws / decisive | 68.7% / 79.4% |
| Signals (non-exclusive) | AP_UNDERUTILIZATION 8, REPETITIVE_BOARD 29, DEFENSIVE_DEADLOCK 33, RANDOM_POLICY 2, SEARCH_BUDGET_LIMITATION 13, LACK_OF_OFFENSIVE_MOBILITY 7, POLICY_PASSIVITY 7 |
| Classification | MULTIPLE_FACTORS 32, DEFENSIVE_DEADLOCK 1 |

### Card usage (both seats; opportunity unit = decision × card instance with ≥ 1 legal play)

| Card | Drawn | Played (excl / gen) | Converted | Discarded | Excl. opportunities | HP dmg | Kills | Imm. wins |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| ARROW_VOLLEY | 736 | 5 (5 / 0) | 480 | 171 | 768 | 10 | 2 | 1 |
| ASSAULT | 1314 | 387 (387 / 0) | 0 | 566 | 2102 | 823 | 158 | 22 |
| CAVALRY_CHARGE | 453 | 181 (181 / 0) | 189 | 42 | 900 | 240 | 88 | 2 |
| FORTIFY | 759 | 555 (88 / 467) | 0 | 166 | 1451 | 0 | 0 | 0 |
| GALLOP | 747 | 112 (70 / 42) | 0 | 561 | 2418 | 0 | 0 | 2 |
| HEAVY_STRIKE | 488 | 134 (134 / 0) | 0 | 321 | 322 | 374 | 121 | 5 |
| MARCH | 656 | 114 (49 / 65) | 0 | 394 | 5708 | 0 | 0 | 1 |
| MOBILIZE | 706 | 96 (96 / 0) | 0 | 486 | 4388 | 0 | 0 | 0 |
| PINCER | 404 | 17 (17 / 0) | 0 | 244 | 158 | 37 | 8 | 0 |
| REPOSITION | 766 | 189 (120 / 69) | 0 | 546 | 1786 | 0 | 0 | 0 |

## Failures

None.

_Manifest: 84 cases, 84 unique inputs, 0 duplicates, 24 mirror cases; first seat 0/1 = 42/42._

_Results digest: `740460b4d66a57056c44e0cdddbd97e1f5138ed068572bc1fb78240aef69df6c`_
