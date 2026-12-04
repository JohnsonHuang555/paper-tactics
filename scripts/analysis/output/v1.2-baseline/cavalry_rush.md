# Cavalry Rush & King Survivability — Sequential Atomic Action Search

- **Ruleset**: `v1.2-baseline`
- **Generator**: `scripts/analysis/` (Python stdlib, deterministic)
- **前提**: **relaxed-model estimate**：防守方不行動（R1）；卡牌只受整副牌張數限制、忽略抽牌順序（R2）；戰術轉換與堅守陣地未建模（R3）；行軍/疾行/轉陣的通用效果併入調兵預算（R4）→ 結果是**最早回合的下限估計**，不是精確最早合法擊殺回合
- **前提**: 每個結果都附 witness 行動序列，並以**真實主帥 HP** 由 `action_search.replay()` 逐一重新驗證合法性後才輸出
- **前提**: 攻擊方棋子可從己方兩排任意格出發（多起點）；搜尋上限：單兵 7、雙兵 4 個己方回合
- **前提**: 本版本卡牌 AP：夾擊 1、萬箭齊發 1、鐵騎衝鋒 1；正式主帥 HP = 4（表中 HP3/4/5 為比較）
- **前提**: T = 全域玩家回合；先手第 k 個己方回合 = T(2k−1)，後手 = T(2k)；— = 搜尋上限內未達成

## A. 斬首（主帥站在本陣 (3,6)）

| 情境 | 攻擊方 | 卡牌 | 席次 | HP3 | HP4 | HP5 |
|---|---|---|---|---:|---:|---:|
| K1 主帥獨守本陣 | 馬 | 有 | 先手 | T3 | T5 | T5 |
| K1 主帥獨守本陣 | 馬 | 有 | 後手 | T4 | T4 | T4 |
| K1 主帥獨守本陣 | 馬 | 無 | 先手 | T11 | T13 | — |
| K1 主帥獨守本陣 | 馬 | 無 | 後手 | T12 | T14 | — |
| K1 主帥獨守本陣 | 弓 | 有 | 先手 | T5 | T5 | T5 |
| K1 主帥獨守本陣 | 弓 | 有 | 後手 | T6 | T6 | T6 |
| K1 主帥獨守本陣 | 弓 | 無 | 先手 | T7 | T9 | T11 |
| K1 主帥獨守本陣 | 弓 | 無 | 後手 | T8 | T10 | T12 |
| K1 主帥獨守本陣 | 步 | 有 | 先手 | T9 | T9 | T9 |
| K1 主帥獨守本陣 | 步 | 有 | 後手 | T10 | T10 | T10 |
| K1 主帥獨守本陣 | 步 | 無 | 先手 | T11 | T13 | — |
| K1 主帥獨守本陣 | 步 | 無 | 後手 | T12 | T14 | — |
| K2 主帥 + 步兵 (2,5)(4,5) | 馬 | 有 | 先手 | T3 | T5 | T5 |
| K2 主帥 + 步兵 (2,5)(4,5) | 馬 | 有 | 後手 | T4 | T4 | T4 |
| K2 主帥 + 步兵 (2,5)(4,5) | 馬 | 無 | 先手 | T11 | T13 | — |
| K2 主帥 + 步兵 (2,5)(4,5) | 馬 | 無 | 後手 | T12 | T14 | — |
| K2 主帥 + 步兵 (2,5)(4,5) | 弓 | 有 | 先手 | T5 | T5 | T5 |
| K2 主帥 + 步兵 (2,5)(4,5) | 弓 | 有 | 後手 | T6 | T6 | T6 |
| K2 主帥 + 步兵 (2,5)(4,5) | 弓 | 無 | 先手 | T7 | T9 | T11 |
| K2 主帥 + 步兵 (2,5)(4,5) | 弓 | 無 | 後手 | T8 | T10 | T12 |
| K2 主帥 + 步兵 (2,5)(4,5) | 步 | 有 | 先手 | T9 | T9 | T9 |
| K2 主帥 + 步兵 (2,5)(4,5) | 步 | 有 | 後手 | T10 | T10 | T10 |
| K2 主帥 + 步兵 (2,5)(4,5) | 步 | 無 | 先手 | T11 | T13 | — |
| K2 主帥 + 步兵 (2,5)(4,5) | 步 | 無 | 後手 | T12 | T14 | — |
| K3 主帥 + 步兵正前方 (3,5) | 馬 | 有 | 先手 | T5 | T5 | T5 |
| K3 主帥 + 步兵正前方 (3,5) | 馬 | 有 | 後手 | T6 | T6 | T6 |
| K3 主帥 + 步兵正前方 (3,5) | 馬 | 無 | 先手 | T13 | — | — |
| K3 主帥 + 步兵正前方 (3,5) | 馬 | 無 | 後手 | T14 | — | — |
| K3 主帥 + 步兵正前方 (3,5) | 弓 | 有 | 先手 | T5 | T5 | T5 |
| K3 主帥 + 步兵正前方 (3,5) | 弓 | 有 | 後手 | T6 | T6 | T6 |
| K3 主帥 + 步兵正前方 (3,5) | 弓 | 無 | 先手 | T7 | T9 | T11 |
| K3 主帥 + 步兵正前方 (3,5) | 弓 | 無 | 後手 | T8 | T10 | T12 |
| K3 主帥 + 步兵正前方 (3,5) | 步 | 有 | 先手 | T9 | T11 | T11 |
| K3 主帥 + 步兵正前方 (3,5) | 步 | 有 | 後手 | T10 | T12 | T12 |
| K3 主帥 + 步兵正前方 (3,5) | 步 | 無 | 先手 | T13 | — | — |
| K3 主帥 + 步兵正前方 (3,5) | 步 | 無 | 後手 | T14 | — | — |
| K1 主帥獨守本陣 | 馬+弓 | 有 | 先手 | T3 | T5 | T5 |
| K1 主帥獨守本陣 | 馬+弓 | 有 | 後手 | T4 | T4 | T4 |

## B. 攻陷本陣（主帥已撤離）與斬首撤離的主帥 (6,6)

| 情境 | 攻擊方 | 卡牌 | 席次 | 攻陷本陣 | 斬首 HP4 |
|---|---|---|---|---:|---:|
| B1 主帥撤離到 (6,6)，本陣無守 | 馬 | 有 | 先手 | T3 | T5 |
| B1 主帥撤離到 (6,6)，本陣無守 | 馬 | 有 | 後手 | T4 | T4 |
| B1 主帥撤離到 (6,6)，本陣無守 | 馬 | 無 | 先手 | T9 | T13 |
| B1 主帥撤離到 (6,6)，本陣無守 | 馬 | 無 | 後手 | T10 | T14 |
| B2 撤離 + 步兵守本陣兩側 (2,6)(4,6) | 馬 | 有 | 先手 | T3 | T5 |
| B2 撤離 + 步兵守本陣兩側 (2,6)(4,6) | 馬 | 有 | 後手 | T4 | T4 |
| B2 撤離 + 步兵守本陣兩側 (2,6)(4,6) | 馬 | 無 | 先手 | T9 | T13 |
| B2 撤離 + 步兵守本陣兩側 (2,6)(4,6) | 馬 | 無 | 後手 | T10 | T14 |
| B3 撤離 + 步兵守本陣正前方 (3,5) | 馬 | 有 | 先手 | T5 | T5 |
| B3 撤離 + 步兵守本陣正前方 (3,5) | 馬 | 有 | 後手 | T4 | T4 |
| B3 撤離 + 步兵守本陣正前方 (3,5) | 馬 | 無 | 先手 | T11 | T13 |
| B3 撤離 + 步兵守本陣正前方 (3,5) | 馬 | 無 | 後手 | T12 | T14 |
| B4 撤離 + 步兵 (3,5)(2,6)(4,6) 三面守 | 馬 | 有 | 先手 | T5 | T5 |
| B4 撤離 + 步兵 (3,5)(2,6)(4,6) 三面守 | 馬 | 有 | 後手 | T4 | T4 |
| B4 撤離 + 步兵 (3,5)(2,6)(4,6) 三面守 | 馬 | 無 | 先手 | T13 | T13 |
| B4 撤離 + 步兵 (3,5)(2,6)(4,6) 三面守 | 馬 | 無 | 後手 | T14 | T14 |

## C. Witness 行動序列（已驗證）

以下列出每個情境 / 攻擊方 / 席次中**最早**結果的一條序列（有卡模式）。完整清單見 JSON。

- **B1 主帥撤離到 (6,6)，本陣無守 · 馬 · 先手 · 攻陷本陣 → T3**：起點 C1@(3, 0) ｜ T1: GALLOP(C1→(3, 4)) ｜ T3: CHARGE(C1→(3, 6))
- **B1 主帥撤離到 (6,6)，本陣無守 · 馬 · 先手 · 斬首 HP3 → T3**：起點 C1@(6, 1) ｜ T1: GALLOP(C1→(6, 5)) ｜ T3: HEAVY_STRIKE(C1⚔k1)
- **B1 主帥撤離到 (6,6)，本陣無守 · 馬 · 先手 · 斬首 HP4 → T5**：起點 C1@(5, 1) ｜ T1: MOBILIZE(C1→(5, 4)) ｜ T3: CHARGE(C1→(5, 6)⚔k1) ｜ T5: HEAVY_STRIKE(C1⚔k1)
- **B1 主帥撤離到 (6,6)，本陣無守 · 馬 · 後手 · 攻陷本陣 → T4**：起點 C1@(3, 0) ｜ T2: GALLOP(C1→(3, 4)) ｜ T4: CHARGE(C1→(3, 6))
- **B1 主帥撤離到 (6,6)，本陣無守 · 馬 · 後手 · 斬首 HP3 → T4**：起點 C1@(6, 1) ｜ T2: GALLOP(C1→(6, 5)) ｜ T4: HEAVY_STRIKE(C1⚔k1)
- **B1 主帥撤離到 (6,6)，本陣無守 · 馬 · 後手 · 斬首 HP4 → T4**：起點 C1@(6, 1) ｜ T2: GALLOP(C1→(6, 5)); ASSAULT(C1⚔k1) ｜ T4: HEAVY_STRIKE(C1⚔k1)
- **B2 撤離 + 步兵守本陣兩側 (2,6)(4,6) · 馬 · 先手 · 攻陷本陣 → T3**：起點 C1@(3, 0) ｜ T1: GALLOP(C1→(3, 4)) ｜ T3: CHARGE(C1→(3, 6))
- **B2 撤離 + 步兵守本陣兩側 (2,6)(4,6) · 馬 · 先手 · 斬首 HP3 → T3**：起點 C1@(6, 1) ｜ T1: GALLOP(C1→(6, 5)) ｜ T3: HEAVY_STRIKE(C1⚔k1)
- **B2 撤離 + 步兵守本陣兩側 (2,6)(4,6) · 馬 · 先手 · 斬首 HP4 → T5**：起點 C1@(5, 1) ｜ T1: MOBILIZE(C1→(5, 4)) ｜ T3: CHARGE(C1→(5, 6)⚔k1) ｜ T5: HEAVY_STRIKE(C1⚔k1)
- **B2 撤離 + 步兵守本陣兩側 (2,6)(4,6) · 馬 · 後手 · 攻陷本陣 → T4**：起點 C1@(3, 0) ｜ T2: GALLOP(C1→(3, 4)) ｜ T4: CHARGE(C1→(3, 6))
- **B2 撤離 + 步兵守本陣兩側 (2,6)(4,6) · 馬 · 後手 · 斬首 HP3 → T4**：起點 C1@(6, 1) ｜ T2: GALLOP(C1→(6, 5)) ｜ T4: HEAVY_STRIKE(C1⚔k1)
- **B2 撤離 + 步兵守本陣兩側 (2,6)(4,6) · 馬 · 後手 · 斬首 HP4 → T4**：起點 C1@(6, 1) ｜ T2: GALLOP(C1→(6, 5)); ASSAULT(C1⚔k1) ｜ T4: HEAVY_STRIKE(C1⚔k1)
- **B3 撤離 + 步兵守本陣正前方 (3,5) · 馬 · 先手 · 攻陷本陣 → T5**：起點 C1@(0, 1) ｜ T1: MOBILIZE(C1→(0, 4)) ｜ T3: MOBILIZE(C1→(0, 6)) ｜ T5: CHARGE(C1→(3, 6))
- **B3 撤離 + 步兵守本陣正前方 (3,5) · 馬 · 先手 · 斬首 HP3 → T3**：起點 C1@(6, 1) ｜ T1: GALLOP(C1→(6, 5)) ｜ T3: HEAVY_STRIKE(C1⚔k1)
- **B3 撤離 + 步兵守本陣正前方 (3,5) · 馬 · 先手 · 斬首 HP4 → T5**：起點 C1@(5, 1) ｜ T1: MOBILIZE(C1→(5, 4)) ｜ T3: CHARGE(C1→(5, 6)⚔k1) ｜ T5: HEAVY_STRIKE(C1⚔k1)
- **B3 撤離 + 步兵守本陣正前方 (3,5) · 馬 · 後手 · 攻陷本陣 → T4**：起點 C1@(3, 0) ｜ T2: GALLOP(C1→(3, 4)); ASSAULT(C1⚔i1) ｜ T4: ASSAULT(C1⚔i1); GALLOP(C1→(3, 6))
- **B3 撤離 + 步兵守本陣正前方 (3,5) · 馬 · 後手 · 斬首 HP3 → T4**：起點 C1@(6, 1) ｜ T2: GALLOP(C1→(6, 5)) ｜ T4: HEAVY_STRIKE(C1⚔k1)
- **B3 撤離 + 步兵守本陣正前方 (3,5) · 馬 · 後手 · 斬首 HP4 → T4**：起點 C1@(6, 1) ｜ T2: GALLOP(C1→(6, 5)); ASSAULT(C1⚔k1) ｜ T4: HEAVY_STRIKE(C1⚔k1)
- **B4 撤離 + 步兵 (3,5)(2,6)(4,6) 三面守 · 馬 · 先手 · 攻陷本陣 → T5**：起點 C1@(2, 0) ｜ T1: BASIC_MOVE(C1→(3, 0)) ｜ T3: GALLOP(C1→(3, 4)); ASSAULT(C1⚔i1) ｜ T5: ASSAULT(C1⚔i1); GALLOP(C1→(3, 6))
- **B4 撤離 + 步兵 (3,5)(2,6)(4,6) 三面守 · 馬 · 先手 · 斬首 HP3 → T3**：起點 C1@(6, 1) ｜ T1: GALLOP(C1→(6, 5)) ｜ T3: HEAVY_STRIKE(C1⚔k1)
- **B4 撤離 + 步兵 (3,5)(2,6)(4,6) 三面守 · 馬 · 先手 · 斬首 HP4 → T5**：起點 C1@(5, 1) ｜ T1: MOBILIZE(C1→(5, 4)) ｜ T3: CHARGE(C1→(5, 6)⚔k1) ｜ T5: HEAVY_STRIKE(C1⚔k1)
- **B4 撤離 + 步兵 (3,5)(2,6)(4,6) 三面守 · 馬 · 後手 · 攻陷本陣 → T4**：起點 C1@(3, 0) ｜ T2: GALLOP(C1→(3, 4)); ASSAULT(C1⚔i1) ｜ T4: ASSAULT(C1⚔i1); GALLOP(C1→(3, 6))
- **B4 撤離 + 步兵 (3,5)(2,6)(4,6) 三面守 · 馬 · 後手 · 斬首 HP3 → T4**：起點 C1@(6, 1) ｜ T2: GALLOP(C1→(6, 5)) ｜ T4: HEAVY_STRIKE(C1⚔k1)
- **B4 撤離 + 步兵 (3,5)(2,6)(4,6) 三面守 · 馬 · 後手 · 斬首 HP4 → T4**：起點 C1@(6, 1) ｜ T2: GALLOP(C1→(6, 5)); ASSAULT(C1⚔k1) ｜ T4: HEAVY_STRIKE(C1⚔k1)
- **K1 主帥獨守本陣 · 弓 · 先手 · 斬首 HP3 → T5**：起點 A1@(1, 1) ｜ T1: BASIC_MOVE(A1→(2, 2)) ｜ T3: BASIC_MOVE(A1→(3, 3)) ｜ T5: HEAVY_STRIKE(A1⚔k1)
- **K1 主帥獨守本陣 · 弓 · 先手 · 斬首 HP4 → T5**：起點 A1@(1, 1) ｜ T1: BASIC_MOVE(A1→(2, 2)) ｜ T3: BASIC_MOVE(A1→(3, 3)); BASIC_ATTACK(A1⚔k1) ｜ T5: HEAVY_STRIKE(A1⚔k1)
- **K1 主帥獨守本陣 · 弓 · 後手 · 斬首 HP3 → T6**：起點 A1@(1, 1) ｜ T2: BASIC_MOVE(A1→(2, 2)) ｜ T4: BASIC_MOVE(A1→(3, 3)) ｜ T6: HEAVY_STRIKE(A1⚔k1)
- **K1 主帥獨守本陣 · 弓 · 後手 · 斬首 HP4 → T6**：起點 A1@(1, 1) ｜ T2: BASIC_MOVE(A1→(2, 2)) ｜ T4: BASIC_MOVE(A1→(3, 3)); BASIC_ATTACK(A1⚔k1) ｜ T6: HEAVY_STRIKE(A1⚔k1)
- **K1 主帥獨守本陣 · 步 · 先手 · 斬首 HP3 → T9**：起點 I1@(3, 1) ｜ T1: BASIC_MOVE(I1→(3, 2)) ｜ T3: BASIC_MOVE(I1→(3, 3)) ｜ T5: BASIC_MOVE(I1→(3, 4)) ｜ T7: BASIC_MOVE(I1→(3, 5)) ｜ T9: HEAVY_STRIKE(I1⚔k1)
- **K1 主帥獨守本陣 · 步 · 先手 · 斬首 HP4 → T9**：起點 I1@(3, 1) ｜ T1: BASIC_MOVE(I1→(3, 2)) ｜ T3: BASIC_MOVE(I1→(3, 3)) ｜ T5: BASIC_MOVE(I1→(3, 4)) ｜ T7: BASIC_MOVE(I1→(3, 5)); ASSAULT(I1⚔k1) ｜ T9: HEAVY_STRIKE(I1⚔k1)
- **K1 主帥獨守本陣 · 步 · 後手 · 斬首 HP3 → T10**：起點 I1@(3, 1) ｜ T2: BASIC_MOVE(I1→(3, 2)) ｜ T4: BASIC_MOVE(I1→(3, 3)) ｜ T6: BASIC_MOVE(I1→(3, 4)) ｜ T8: BASIC_MOVE(I1→(3, 5)) ｜ T10: HEAVY_STRIKE(I1⚔k1)
- **K1 主帥獨守本陣 · 步 · 後手 · 斬首 HP4 → T10**：起點 I1@(3, 1) ｜ T2: BASIC_MOVE(I1→(3, 2)) ｜ T4: BASIC_MOVE(I1→(3, 3)) ｜ T6: BASIC_MOVE(I1→(3, 4)) ｜ T8: BASIC_MOVE(I1→(3, 5)); ASSAULT(I1⚔k1) ｜ T10: HEAVY_STRIKE(I1⚔k1)
- **K1 主帥獨守本陣 · 馬 · 先手 · 斬首 HP3 → T3**：起點 C1@(3, 1) ｜ T1: GALLOP(C1→(3, 5)) ｜ T3: HEAVY_STRIKE(C1⚔k1)
- **K1 主帥獨守本陣 · 馬 · 先手 · 斬首 HP4 → T5**：起點 C1@(2, 1) ｜ T1: MOBILIZE(C1→(2, 4)) ｜ T3: CHARGE(C1→(2, 6)⚔k1) ｜ T5: HEAVY_STRIKE(C1⚔k1)
- **K1 主帥獨守本陣 · 馬 · 後手 · 斬首 HP3 → T4**：起點 C1@(3, 1) ｜ T2: GALLOP(C1→(3, 5)) ｜ T4: HEAVY_STRIKE(C1⚔k1)
- **K1 主帥獨守本陣 · 馬 · 後手 · 斬首 HP4 → T4**：起點 C1@(3, 1) ｜ T2: GALLOP(C1→(3, 5)); ASSAULT(C1⚔k1) ｜ T4: HEAVY_STRIKE(C1⚔k1)
- **K1 主帥獨守本陣 · 馬+弓 · 先手 · 斬首 HP3 → T3**：起點 C1@(3, 1), A2@(0, 0) ｜ T1: GALLOP(C1→(3, 5)) ｜ T3: HEAVY_STRIKE(C1⚔k1)
- **K1 主帥獨守本陣 · 馬+弓 · 先手 · 斬首 HP4 → T5**：起點 C1@(0, 0), A2@(1, 1) ｜ T1: BASIC_MOVE(A2→(2, 2)) ｜ T3: BASIC_MOVE(A2→(3, 3)); BASIC_ATTACK(A2⚔k1) ｜ T5: HEAVY_STRIKE(A2⚔k1)
- **K1 主帥獨守本陣 · 馬+弓 · 後手 · 斬首 HP3 → T4**：起點 C1@(3, 1), A2@(1, 0) ｜ T2: BASIC_MOVE(A2→(0, 1)); GALLOP(C1→(3, 5)) ｜ T4: HEAVY_STRIKE(C1⚔k1)
- **K1 主帥獨守本陣 · 馬+弓 · 後手 · 斬首 HP4 → T4**：起點 C1@(3, 1), A2@(0, 0) ｜ T2: GALLOP(C1→(3, 5)); ASSAULT(C1⚔k1) ｜ T4: HEAVY_STRIKE(C1⚔k1)
- **K2 主帥 + 步兵 (2,5)(4,5) · 弓 · 先手 · 斬首 HP3 → T5**：起點 A1@(1, 1) ｜ T1: BASIC_MOVE(A1→(2, 2)) ｜ T3: BASIC_ATTACK(A1⚔i1); BASIC_MOVE(A1→(3, 3)) ｜ T5: HEAVY_STRIKE(A1⚔k1)
- **K2 主帥 + 步兵 (2,5)(4,5) · 弓 · 先手 · 斬首 HP4 → T5**：起點 A1@(1, 1) ｜ T1: BASIC_MOVE(A1→(2, 2)) ｜ T3: BASIC_MOVE(A1→(3, 3)); BASIC_ATTACK(A1⚔k1) ｜ T5: HEAVY_STRIKE(A1⚔k1)
- **K2 主帥 + 步兵 (2,5)(4,5) · 弓 · 後手 · 斬首 HP3 → T6**：起點 A1@(1, 1) ｜ T2: BASIC_MOVE(A1→(2, 2)) ｜ T4: BASIC_ATTACK(A1⚔i1); BASIC_MOVE(A1→(3, 3)) ｜ T6: HEAVY_STRIKE(A1⚔k1)
- **K2 主帥 + 步兵 (2,5)(4,5) · 弓 · 後手 · 斬首 HP4 → T6**：起點 A1@(1, 1) ｜ T2: BASIC_MOVE(A1→(2, 2)) ｜ T4: BASIC_MOVE(A1→(3, 3)); BASIC_ATTACK(A1⚔k1) ｜ T6: HEAVY_STRIKE(A1⚔k1)
- **K2 主帥 + 步兵 (2,5)(4,5) · 步 · 先手 · 斬首 HP3 → T9**：起點 I1@(3, 1) ｜ T1: BASIC_MOVE(I1→(3, 2)) ｜ T3: BASIC_MOVE(I1→(3, 3)) ｜ T5: BASIC_MOVE(I1→(3, 4)) ｜ T7: BASIC_MOVE(I1→(3, 5)) ｜ T9: HEAVY_STRIKE(I1⚔k1)
- **K2 主帥 + 步兵 (2,5)(4,5) · 步 · 先手 · 斬首 HP4 → T9**：起點 I1@(3, 1) ｜ T1: BASIC_MOVE(I1→(3, 2)) ｜ T3: BASIC_MOVE(I1→(3, 3)) ｜ T5: BASIC_MOVE(I1→(3, 4)) ｜ T7: BASIC_MOVE(I1→(3, 5)); ASSAULT(I1⚔k1) ｜ T9: HEAVY_STRIKE(I1⚔k1)
- **K2 主帥 + 步兵 (2,5)(4,5) · 步 · 後手 · 斬首 HP3 → T10**：起點 I1@(3, 1) ｜ T2: BASIC_MOVE(I1→(3, 2)) ｜ T4: BASIC_MOVE(I1→(3, 3)) ｜ T6: BASIC_MOVE(I1→(3, 4)) ｜ T8: BASIC_MOVE(I1→(3, 5)) ｜ T10: HEAVY_STRIKE(I1⚔k1)
- **K2 主帥 + 步兵 (2,5)(4,5) · 步 · 後手 · 斬首 HP4 → T10**：起點 I1@(3, 1) ｜ T2: BASIC_MOVE(I1→(3, 2)) ｜ T4: BASIC_MOVE(I1→(3, 3)) ｜ T6: BASIC_MOVE(I1→(3, 4)) ｜ T8: BASIC_MOVE(I1→(3, 5)); ASSAULT(I1⚔k1) ｜ T10: HEAVY_STRIKE(I1⚔k1)
- **K2 主帥 + 步兵 (2,5)(4,5) · 馬 · 先手 · 斬首 HP3 → T3**：起點 C1@(3, 1) ｜ T1: GALLOP(C1→(3, 5)) ｜ T3: HEAVY_STRIKE(C1⚔k1)
- **K2 主帥 + 步兵 (2,5)(4,5) · 馬 · 先手 · 斬首 HP4 → T5**：起點 C1@(3, 0) ｜ T1: GALLOP(C1→(3, 4)) ｜ T3: BASIC_MOVE(C1→(3, 5)); BASIC_ATTACK(C1⚔k1) ｜ T5: HEAVY_STRIKE(C1⚔k1)
- **K2 主帥 + 步兵 (2,5)(4,5) · 馬 · 後手 · 斬首 HP3 → T4**：起點 C1@(3, 1) ｜ T2: GALLOP(C1→(3, 5)) ｜ T4: HEAVY_STRIKE(C1⚔k1)
- **K2 主帥 + 步兵 (2,5)(4,5) · 馬 · 後手 · 斬首 HP4 → T4**：起點 C1@(3, 1) ｜ T2: GALLOP(C1→(3, 5)); ASSAULT(C1⚔k1) ｜ T4: HEAVY_STRIKE(C1⚔k1)
- **K3 主帥 + 步兵正前方 (3,5) · 弓 · 先手 · 斬首 HP3 → T5**：起點 A1@(1, 1) ｜ T1: BASIC_MOVE(A1→(2, 2)) ｜ T3: BASIC_MOVE(A1→(3, 3)) ｜ T5: HEAVY_STRIKE(A1⚔k1)
- **K3 主帥 + 步兵正前方 (3,5) · 弓 · 先手 · 斬首 HP4 → T5**：起點 A1@(1, 1) ｜ T1: BASIC_MOVE(A1→(2, 2)) ｜ T3: BASIC_MOVE(A1→(3, 3)); BASIC_ATTACK(A1⚔k1) ｜ T5: HEAVY_STRIKE(A1⚔k1)
- **K3 主帥 + 步兵正前方 (3,5) · 弓 · 後手 · 斬首 HP3 → T6**：起點 A1@(1, 1) ｜ T2: BASIC_MOVE(A1→(2, 2)) ｜ T4: BASIC_MOVE(A1→(3, 3)) ｜ T6: HEAVY_STRIKE(A1⚔k1)
- **K3 主帥 + 步兵正前方 (3,5) · 弓 · 後手 · 斬首 HP4 → T6**：起點 A1@(1, 1) ｜ T2: BASIC_MOVE(A1→(2, 2)) ｜ T4: BASIC_MOVE(A1→(3, 3)); BASIC_ATTACK(A1⚔k1) ｜ T6: HEAVY_STRIKE(A1⚔k1)
- **K3 主帥 + 步兵正前方 (3,5) · 步 · 先手 · 斬首 HP3 → T9**：起點 I1@(3, 1) ｜ T1: BASIC_MOVE(I1→(3, 2)) ｜ T3: BASIC_MOVE(I1→(3, 3)) ｜ T5: BASIC_MOVE(I1→(3, 4)); ASSAULT(I1⚔i1) ｜ T7: ASSAULT(I1⚔i1); BASIC_MOVE(I1→(3, 5)) ｜ T9: HEAVY_STRIKE(I1⚔k1)
- **K3 主帥 + 步兵正前方 (3,5) · 步 · 先手 · 斬首 HP4 → T11**：起點 I1@(2, 1) ｜ T1: BASIC_MOVE(I1→(2, 2)) ｜ T3: BASIC_MOVE(I1→(2, 3)) ｜ T5: BASIC_MOVE(I1→(2, 4)) ｜ T7: BASIC_MOVE(I1→(2, 5)) ｜ T9: BASIC_MOVE(I1→(2, 6)); ASSAULT(I1⚔k1) ｜ T11: HEAVY_STRIKE(I1⚔k1)
- **K3 主帥 + 步兵正前方 (3,5) · 步 · 後手 · 斬首 HP3 → T10**：起點 I1@(3, 1) ｜ T2: BASIC_MOVE(I1→(3, 2)) ｜ T4: BASIC_MOVE(I1→(3, 3)) ｜ T6: BASIC_MOVE(I1→(3, 4)); ASSAULT(I1⚔i1) ｜ T8: ASSAULT(I1⚔i1); BASIC_MOVE(I1→(3, 5)) ｜ T10: HEAVY_STRIKE(I1⚔k1)
- **K3 主帥 + 步兵正前方 (3,5) · 步 · 後手 · 斬首 HP4 → T12**：起點 I1@(2, 1) ｜ T2: BASIC_MOVE(I1→(2, 2)) ｜ T4: BASIC_MOVE(I1→(2, 3)) ｜ T6: BASIC_MOVE(I1→(2, 4)) ｜ T8: BASIC_MOVE(I1→(2, 5)) ｜ T10: BASIC_MOVE(I1→(2, 6)); ASSAULT(I1⚔k1) ｜ T12: HEAVY_STRIKE(I1⚔k1)
- **K3 主帥 + 步兵正前方 (3,5) · 馬 · 先手 · 斬首 HP3 → T5**：起點 C1@(2, 1) ｜ T1: GALLOP(C1→(2, 5)) ｜ T3: ASSAULT(C1⚔i1); BASIC_MOVE(C1→(2, 6)) ｜ T5: HEAVY_STRIKE(C1⚔k1)
- **K3 主帥 + 步兵正前方 (3,5) · 馬 · 先手 · 斬首 HP4 → T5**：起點 C1@(2, 1) ｜ T1: GALLOP(C1→(2, 5)) ｜ T3: BASIC_MOVE(C1→(2, 6)); BASIC_ATTACK(C1⚔k1) ｜ T5: HEAVY_STRIKE(C1⚔k1)
- **K3 主帥 + 步兵正前方 (3,5) · 馬 · 後手 · 斬首 HP3 → T6**：起點 C1@(3, 0) ｜ T2: GALLOP(C1→(3, 4)); ASSAULT(C1⚔i1) ｜ T4: ASSAULT(C1⚔i1); BASIC_MOVE(C1→(3, 5)) ｜ T6: HEAVY_STRIKE(C1⚔k1)
- **K3 主帥 + 步兵正前方 (3,5) · 馬 · 後手 · 斬首 HP4 → T6**：起點 C1@(2, 1) ｜ T2: GALLOP(C1→(2, 5)) ｜ T4: BASIC_MOVE(C1→(2, 6)); BASIC_ATTACK(C1⚔k1) ｜ T6: HEAVY_STRIKE(C1⚔k1)

## D. 單一回合（2 AP）最大 HP 損失 — 攻擊者已就位，依序結算

手牌：每種卡最多 2 張（2 AP 下手牌上限不構成限制）。目標 HP 視為無限，只量測傷害量。

| 攻擊者 | 目標護盾 0 | 護盾 1 | 護盾 2 | 達成方式（護盾 0） |
|---|---:|---:|---:|---|
| 1 枚（步） → 主帥 | 3 | 2 | 1 | HEAVY_STRIKE(I1⚔t1) |
| 2 枚（步+馬） → 主帥 | 4 | 3 | 2 | ASSAULT(C2⚔t1); ASSAULT(I1⚔t1) |
| 3 枚（步+馬+步） → 主帥 | 4 | 3 | 2 | PINCER(I3⚔t1, C2⚔t1); ASSAULT(I1⚔t1) |
| 4 枚（步×2+馬×2） → 主帥 | 4 | 3 | 2 | PINCER(C4⚔t1, C3⚔t1); PINCER(I2⚔t1, I1⚔t1) |
| 2 枚弓 → 主帥 | 4 | 3 | 2 | ASSAULT(A2⚔t1); ASSAULT(A1⚔t1) |
| 4 枚（弓×2+步×2） → 主帥 | 4 | 3 | 2 | ARROW_VOLLEY(A2⚔t1, A1⚔t1); PINCER(I4⚔t1, I3⚔t1) |

### 指定組合

| 組合 | 卡牌合計 AP | 攻擊者 | 目標 | 護盾 | 最大 HP 損失 | 序列 |
|---|---:|---|---|---:|---:|---|
| 夾擊 + 破軍 | 2 | 步+馬+步 | 王 | 0 | 4 | PINCER(I3⚔t1, C2⚔t1); ASSAULT(I1⚔t1) |
| 夾擊 + 破軍 | 2 | 步+馬+步 | 王 | 2 | 2 | PINCER(I3⚔t1, C2⚔t1); ASSAULT(I1⚔t1) |
| 夾擊 + 破軍 | 2 | 步+馬+步 | 步 | 0 | 4 | PINCER(I3⚔t1, C2⚔t1); ASSAULT(I1⚔t1) |
| 夾擊 + 破軍 | 2 | 步+馬+步 | 步 | 2 | 2 | PINCER(I3⚔t1, C2⚔t1); ASSAULT(I1⚔t1) |
| 萬箭齊發 + 破軍 | 2 | 弓+弓+步 | 王 | 0 | 4 | ARROW_VOLLEY(A2⚔t1, A1⚔t1); ASSAULT(I3⚔t1) |
| 萬箭齊發 + 破軍 | 2 | 弓+弓+步 | 王 | 2 | 2 | ARROW_VOLLEY(A2⚔t1, A1⚔t1); ASSAULT(I3⚔t1) |
| 萬箭齊發 + 破軍 | 2 | 弓+弓+步 | 步 | 0 | 6 | ARROW_VOLLEY(A2⚔t1, A1⚔t1); ASSAULT(I3⚔t1) |
| 萬箭齊發 + 破軍 | 2 | 弓+弓+步 | 步 | 2 | 4 | ARROW_VOLLEY(A2⚔t1, A1⚔t1); ASSAULT(I3⚔t1) |
| 夾擊 ×2 | 2 | 步+馬+步+馬 | 王 | 0 | 4 | PINCER(C4⚔t1, I3⚔t1); PINCER(C2⚔t1, I1⚔t1) |
| 夾擊 ×2 | 2 | 步+馬+步+馬 | 王 | 2 | 2 | PINCER(C4⚔t1, I3⚔t1); PINCER(C2⚔t1, I1⚔t1) |
| 夾擊 ×2 | 2 | 步+馬+步+馬 | 步 | 0 | 4 | PINCER(C4⚔t1, I3⚔t1); PINCER(C2⚔t1, I1⚔t1) |
| 夾擊 ×2 | 2 | 步+馬+步+馬 | 步 | 2 | 2 | PINCER(C4⚔t1, I3⚔t1); PINCER(C2⚔t1, I1⚔t1) |
| 萬箭齊發 ×2 | 2 | 弓+弓+弓+弓 | 王 | 0 | 4 | ARROW_VOLLEY(A4⚔t1, A3⚔t1); ARROW_VOLLEY(A2⚔t1, A1⚔t1) |
| 萬箭齊發 ×2 | 2 | 弓+弓+弓+弓 | 王 | 2 | 2 | ARROW_VOLLEY(A4⚔t1, A3⚔t1); ARROW_VOLLEY(A2⚔t1, A1⚔t1) |
| 萬箭齊發 ×2 | 2 | 弓+弓+弓+弓 | 步 | 0 | 8 | ARROW_VOLLEY(A4⚔t1, A3⚔t1); ARROW_VOLLEY(A2⚔t1, A1⚔t1) |
| 萬箭齊發 ×2 | 2 | 弓+弓+弓+弓 | 步 | 2 | 6 | ARROW_VOLLEY(A4⚔t1, A3⚔t1); ARROW_VOLLEY(A2⚔t1, A1⚔t1) |
| 夾擊 + 萬箭齊發 | 2 | 步+步+弓+弓 | 王 | 0 | 4 | ARROW_VOLLEY(A4⚔t1, A3⚔t1); PINCER(I2⚔t1, I1⚔t1) |
| 夾擊 + 萬箭齊發 | 2 | 步+步+弓+弓 | 王 | 2 | 2 | ARROW_VOLLEY(A4⚔t1, A3⚔t1); PINCER(I2⚔t1, I1⚔t1) |
| 夾擊 + 萬箭齊發 | 2 | 步+步+弓+弓 | 步 | 0 | 6 | ARROW_VOLLEY(A4⚔t1, A3⚔t1); PINCER(I2⚔t1, I1⚔t1) |
| 夾擊 + 萬箭齊發 | 2 | 步+步+弓+弓 | 步 | 2 | 4 | ARROW_VOLLEY(A4⚔t1, A3⚔t1); PINCER(I2⚔t1, I1⚔t1) |
| 重擊 | 2 | 步 | 王 | 0 | 3 | HEAVY_STRIKE(I1⚔t1) |
| 重擊 | 2 | 步 | 王 | 2 | 1 | HEAVY_STRIKE(I1⚔t1) |
| 重擊 | 2 | 步 | 步 | 0 | 3 | HEAVY_STRIKE(I1⚔t1) |
| 重擊 | 2 | 步 | 步 | 2 | 1 | HEAVY_STRIKE(I1⚔t1) |
| 破軍 ×2 | 2 | 步+馬 | 王 | 0 | 4 | ASSAULT(C2⚔t1); ASSAULT(I1⚔t1) |
| 破軍 ×2 | 2 | 步+馬 | 王 | 2 | 2 | ASSAULT(C2⚔t1); ASSAULT(I1⚔t1) |
| 破軍 ×2 | 2 | 步+馬 | 步 | 0 | 4 | ASSAULT(C2⚔t1); ASSAULT(I1⚔t1) |
| 破軍 ×2 | 2 | 步+馬 | 步 | 2 | 2 | ASSAULT(C2⚔t1); ASSAULT(I1⚔t1) |
| 鐵騎衝鋒 + 破軍 | 2 | 馬+步 | 王 | 0 | 3 | ASSAULT(I2⚔t1); CHARGE(C1→(3, 2)⚔t1) |
| 鐵騎衝鋒 + 破軍 | 2 | 馬+步 | 王 | 2 | 1 | ASSAULT(I2⚔t1); CHARGE(C1→(3, 2)⚔t1) |
| 鐵騎衝鋒 + 破軍 | 2 | 馬+步 | 步 | 0 | 3 | ASSAULT(I2⚔t1); CHARGE(C1→(3, 2)⚔t1) |
| 鐵騎衝鋒 + 破軍 | 2 | 馬+步 | 步 | 2 | 1 | ASSAULT(I2⚔t1); CHARGE(C1→(3, 2)⚔t1) |
| 鐵騎衝鋒 + 夾擊 | 2 | 馬+步+步 | 王 | 0 | 3 | PINCER(I3⚔t1, I2⚔t1); CHARGE(C1→(3, 2)⚔t1) |
| 鐵騎衝鋒 + 夾擊 | 2 | 馬+步+步 | 王 | 2 | 1 | PINCER(I3⚔t1, I2⚔t1); CHARGE(C1→(3, 2)⚔t1) |
| 鐵騎衝鋒 + 夾擊 | 2 | 馬+步+步 | 步 | 0 | 3 | PINCER(I3⚔t1, I2⚔t1); CHARGE(C1→(3, 2)⚔t1) |
| 鐵騎衝鋒 + 夾擊 | 2 | 馬+步+步 | 步 | 2 | 1 | PINCER(I3⚔t1, I2⚔t1); CHARGE(C1→(3, 2)⚔t1) |

