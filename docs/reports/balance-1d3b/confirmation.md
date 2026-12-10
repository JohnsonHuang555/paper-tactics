| metric | A0 | A1 | A2 | A3 |
|---|---:|---:|---:|---:|
| attempted / completed / failed | 288 / 288 / 0 | 288 / 288 / 0 | 288 / 288 / 0 | 288 / 288 / 0 |
| draw rate | 52.8% | 27.8% | 28.8% | 29.2% |
| no-progress / turn-limit draws | 40.3% / 12.5% | 21.5% / 6.3% | 21.5% / 7.3% | 21.5% / 7.6% |
| KK / BC / AE / LKT | 129 / 7 / 0 / 0 | 92 / 3 / 113 / 0 | 99 / 6 / 0 / 100 | 111 / 6 / 0 / 87 |
| first-player match score | 49.7% | 49.7% | 49.8% | 49.7% |
| first-player decisive win rate | 49.3% | 49.5% | 49.8% | 49.5% |
| early wins (≤ 4 turns) | 0.0% | 0.0% | 0.0% | 0.0% |
| formation score range / max matchup | 54.5% / 100.0% | 60.7% / 100.0% | 61.6% / 100.0% | 61.6% / 100.0% |
| turns mean / median / P95 | 39.9 / 41 / 60 | 33.3 / 29 / 60 | 35.2 / 32 / 60 | 36.5 / 34 / 60 |
| first HP damage turn | 4.63 | 4.63 | 4.63 | 4.63 |
| HP damage per AP (aggregate) | 0.428 | 0.442 | 0.434 | 0.433 |
| damage-turn ratio | 28.5% | 32.1% | 31.1% | 30.6% |
| repetition rate | 19.5% | 13.0% | 12.9% | 14.0% |
| AP utilization | 69.1% | 76.2% | 75.0% | 73.6% |
| volley excl / opp / conv | 36 / 2624 / 1825 | 36 / 2438 / 1518 | 33 / 2513 / 1624 | 34 / 2569 / 1678 |
| volley HP dmg / kills / imm. wins | 97 / 32 / 4 | 105 / 32 / 6 | 91 / 29 / 1 | 93 / 30 / 2 |
| charge excl / opp / conv | 628 / 3543 / 901 | 616 / 3527 / 620 | 625 / 3540 / 722 | 626 / 3541 / 766 |
| charge HP dmg / kills / imm. wins | 844 / 319 / 4 | 836 / 319 / 17 | 841 / 319 / 4 | 842 / 319 / 4 |
| lone-king matches | 38.9% | 39.2% | 38.9% | 38.9% |
| first lone turn / turns as lone | 29.9 / 16.7 | 29.5 / 0.0 | 29.8 / 4.7 | 29.5 / 8.0 |
| lone seat won / drew / lost (auto) | 0 / 76 / 40 (0) | 0 / 0 / 113 (113) | 3 / 3 / 109 (100) | 2 / 4 / 108 (87) |
| draws with a lone king | 47.4% | 0.0% | 3.6% | 4.8% |
| invalid / violations / failures | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |

| vs A0 | pairs (completed) | Δdraw [95 % strat. CI] | draw→dec / dec→draw | McNemar p | Holm p | conversion: lone rule / KK+BC | Δturns | ΔfirstDmg | Δaggr. dmg/AP |
|---|---:|---|---|---:|---:|---|---:|---:|---:|
| A1 | 288 (288) | -25.0 pp [-29.5, -20.8] | 72 / 0 | 4.24e-22 | 1.27e-21 | 72 / 0 | -6.60 | 0.00 | 0.014 |
| A2 | 288 (288) | -24.0 pp [-28.5, -19.8] | 69 / 0 | 3.39e-21 | 6.78e-21 | 69 / 0 | -4.68 | 0.00 | 0.006 |
| A3 | 288 (288) | -23.6 pp [-28.1, -19.4] | 68 / 0 | 6.78e-21 | 6.78e-21 | 68 / 0 | -3.40 | 0.00 | 0.006 |

Selection: [
 {
  "code": "A1",
  "rulesetId": "exp-lk-army",
  "passes": true,
  "reasons": []
 },
 {
  "code": "A2",
  "rulesetId": "exp-lk-3",
  "passes": true,
  "reasons": []
 },
 {
  "code": "A3",
  "rulesetId": "exp-lk-5",
  "passes": true,
  "reasons": []
 }
]

