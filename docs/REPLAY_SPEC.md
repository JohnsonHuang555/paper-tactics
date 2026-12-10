# Replay Specification — Phase 1C

> 實作：`src/game/replay/replay.ts`。Replay 紀錄是**內部權威資料**：包含秘密 seed、每一次秘密佈陣編輯，可重建任何一方的手牌與牌庫。**不得**當作玩家可下載的公開 Replay。公開 Replay（賽後去識別化、隱藏資訊政策）需要另外的產品決策。

## 1. Record（schema version 1）

```ts
interface ReplayRecord {
  schemaVersion: 1;
  engine: 'paper-tactics-engine';
  engineVersion: 'phase-1c';        // 行為改變時遞增
  rulesetVersion: 'v1.2-baseline';
  engineRandomVersion: 2;
  matchId: string;
  seed: number;                     // uint32，秘密
  entries: { kind: 'ACTION' | 'SYSTEM'; input: unknown; stateVersion: number }[];
  final: { stateVersion: number; phase: MatchPhase; result: GameResult | null; stateDigest: string };
}
```
- `entries` 只包含**被接受**的輸入，依序：`ACTION` = 玩家 Action（`applyMatchAction`），`SYSTEM` = trusted Command（`applyMatchSystemCommand`：`DEPLOYMENT_TIMEOUT`、`REVEAL_COMPLETE`、`TIMEOUT`）。
- `stateVersion` = 套用該 entry 後的權威版本，必須等於 index + 1（每個被接受的輸入恰好 +1）。
- `final.stateDigest`：權威終局狀態 canonical JSON 的 53-bit 雜湊（cyrb53）。**不是密碼學雜湊**；只是快速偵測終局不一致。防竄改的依據是重新執行，不是雜湊。
- **Digest 語意（1C.1）**：digest 是**一致性檢查**，不是真實性證明。任何人都能修改紀錄後重算 digest；它不能證明紀錄來自伺服器。真實性需要 Phase 5 的伺服器簽章 / 權威儲存。

## 2. API
| API | 說明 |
|---|---|
| `startReplay(rules, {matchId, seed})` | 建立對局與空紀錄（trusted host） |
| `recordStep(rules, session, kind, input)` | 套用輸入；只有成功時才附加 entry |
| `serializeReplay(record)` | canonical JSON（key 排序、無空白）：相同對局 → 相同位元組 |
| `parseReplay(text, limits?)` | 大小限制（JSON.parse 前）→ JSON → 嚴格結構驗證 + 筆數限制 |
| `replayGame(recordOrData, rules, limits?)` | 結構 → 筆數 → 版本 → 版本連續性 → 從 `(matchId, seed)` 重建 → 逐一重新執行 → 比對 |
| `DEFAULT_REPLAY_LIMITS` | `{maxEntries: 10_000, maxSerializedBytes: 5 MiB}`（§8） |

## 3. 驗證流程（`replayGame`，Phase 1C.1 順序）
0. **大小**（只有文字輸入，`parseReplay`；`REPLAY_LIMIT_EXCEEDED`）：UTF-8 位元組數 > `maxSerializedBytes` → 在 `JSON.parse` 之前拒絕（提前結束的計數；長度 > 上限或 3 × 長度 ≤ 上限時 O(1) 判定）。
1. **結構**（`REPLAY_MALFORMED`）：欄位剛好、型別正確、seed 為 uint32、entries 為陣列。
2. **筆數**（`REPLAY_LIMIT_EXCEEDED`）：`entries.length > maxEntries` → 在解析任何 entry 之前拒絕。**物件輸入同樣適用**（已解析的物件、`length = 1e9` 的稀疏陣列都以長度拒絕，從不重新序列化來量大小）。之後才逐筆檢查 entry 結構（kind、input、整數 stateVersion）與 final 結構。
3. **版本**（`REPLAY_VERSION_MISMATCH`）：schema、engine、engineVersion、rulesetVersion、engineRandomVersion 都必須與目前 Engine 相同。**不相容版本明確拒絕**，絕不以新規則重播舊紀錄。
4. **版本連續性**（`REPLAY_MALFORMED`）：entry i 的 `stateVersion = i + 1`；`final.stateVersion = entries.length`。
5. **重新執行**：`createMatch(matchId, seed)` 後依序套用每個 entry；任何被拒絕的 entry → `REPLAY_ILLEGAL_ENTRY`（附 `entryIndex`）；版本不符 → `REPLAY_MISMATCH`。系統 Command 的身分（matchId / 階段 / 回合）由正常的 Engine 檢查驗證；玩家 entry 若偽造成系統 Command 會被拒。
6. **終局比對**：重新計算的 `final`（版本、階段、結果、digest）必須與紀錄完全相同，否則 `REPLAY_MISMATCH`。
7. 棋盤、HP、勝負、卡牌、RNG 狀態都來自重新執行，**從不**信任紀錄宣稱的值。`replayGame` 不修改輸入。

## 4. 決定性保證
相同 Replay → 相同最終 `MatchState`（含 RNG 狀態、牌庫、手牌、版本）、相同完整事件序列、相同結果（測試以位元組比較）。

## 5. 相容性
- `ENGINE_RANDOM_VERSION = 2`：牌庫串流、卡牌 ID 串流（Phase 1B.1）、Phase 1C 新增的先手串流與佈陣 unit id 串流（獨立 salt，不改變任何既有輸出；之前沒有任何正式 Replay，因此不升版）。
- 任何改變重播結果的 Engine 行為變更，都必須遞增 `ENGINE_VERSION` 或 `engineRandomVersion`；舊紀錄將被明確拒絕。
- 歷史 Replay 遷移、公開分享、資料庫儲存、索引、觀戰服務：不在本階段範圍。

## 6. 測試
`tests/game/replay/replay.test.ts`：完整對局（秘密佈陣、手動自動補足、鎖定、佈陣超時、亮陣、固定 seed 隨機戰鬥含回合超時，至 FINISHED）序列化 → 解析 → 重播完全相同；同 seed 位元組相同、不同 seed 不同；竄改結果 / digest / 版本 / 佈陣輸入被偵測；插入非法 entry 在正確 index 被拒；SYSTEM 改成 ACTION 被拒；5 種版本不相容；7 種結構錯誤；不修改輸入。`tests/game/regression/match-scenarios.test.ts` 的 6 個情境也全部重播比對。

## 7. Phase 1C.1 測試
`tests/game/replay/replay-limits.test.ts`：預設限制值；正常完整對局通過；超過筆數（物件 / 文字）、超過大小、10,001 筆物件、`length = 1e9` 稀疏陣列 → `REPLAY_LIMIT_EXCEEDED` 且 `applyMatchAction` / `applyMatchSystemCommand` **完全沒有被呼叫**（spy 驗證，含正向對照）；驗證順序（結構 > 筆數 > 版本 > 連續性 > 重播；大小 > JSON 解析）；無效 limits 明確拒絕；UTF-8 計數（ASCII、中文、2-byte、surrogate pair、孤立 surrogate）。情境 E 與 property test 亦覆蓋。

## 8. Resource Limits（Phase 1C.1 F05）
- `ReplayLimits {maxEntries, maxSerializedBytes}` 可設定；預設 10,000 筆 / 5 MiB。**這是暫定的技術上限，不是產品規則**。
- 實測（`recordFullMatch` 三個固定 seed，打到 60 回合和局）：222–224 筆、29.6–29.9 KB（約為上限的 2% / 0.6%）。
- 戰鬥階段的理論筆數有上限（60 回合 × 每回合少量 AP 行動 + 轉換 + END_TURN / DISCARD / TIMEOUT）。**佈陣階段沒有 Engine 層的上限**：60 秒內的編輯次數只受 Host 限制；Phase 5 伺服器必須對佈陣 Action 做速率限制，否則濫用者的紀錄可能超過 10,000 筆而無法重播。
- 限制不合法（非正整數）→ `REPLAY_MALFORMED`，絕不默默忽略。
- `recordStep` 每步複製 entries / events 陣列（不可變 session），整場成本 O(n²)。以實測 n ≈ 220 筆 / ≈ 650 事件而言可忽略；保留現狀（低風險、不改 API）。Phase 1D 的大量模擬**只保留摘要、代表性對局、異常對局與失敗對局的 Replay**，不為每一場模擬保留完整紀錄。
- `ENGINE_VERSION` 仍為 `phase-1c`：Phase 1C.1 沒有改變任何被接受的 Action 或結算結果，既有紀錄重播結果不變。

## 9. Recorder ↔ Parser 邊界（Phase 1D.1 P2-02）
- **recordStep**：新增可選 `limits`（預設 `DEFAULT_REPLAY_LIMITS`）。紀錄已有 `maxEntries` 筆時，下一步在 Engine 執行**之前**以 `REPLAY_LIMIT_EXCEEDED` 拒絕（不套用、session 不變），所以 recorder 不會產生預設 parser 因筆數而拒絕的紀錄。無效 limits → `REPLAY_MALFORMED`。
- **位元組上限**：不在每一步重新序列化（成本 O(n²)）。被接受的輸入是嚴格解析的（沒有多餘欄位、id 是 Engine id），單筆 entry 的最壞大小有上界；測試證明在 `matchId ≤ 256` 字元時 10,000 × 最壞單筆 + 標頭 < 5 MiB。**Host 必須把 matchId 控制在 256 字元內**（1D.2 simulator 會自動產生短 id）；超過時 `serializeReplay` 的結果可能超過預設大小上限。
- **serializeReplay**：不另加限制（輸出就是記錄本身）；1D.2 可在寫檔前用 `parseReplay(text)` 自我檢查。
- **已解析物件**：筆數上限在逐筆解析之前檢查（Phase 1C.1）；物件內單一 entry 的 `input` 由 Engine 嚴格解析，未知欄位與過長陣列都會被拒絕。
- **大量紀錄的陣列複製**：`recordStep` 每步複製 entries 與累積事件（不可變 session，O(n²)）。實測完整對局 ≈ 220 筆 / 650 事件，成本可忽略；**Phase 1D.2 統一處理計畫**：simulator 只為取樣對局（代表性、異常、失敗）建立 Replay；需要大量記錄時改用只追加 entries、不累積事件的 builder（或分塊陣列），並保留目前 API 作為驗證參考。本階段不重構 Replay Engine。

## 10. Simulator 累積器（Phase 1D.2）
- 新增 `createReplayAccumulator(rules, {matchId, seed}, limits?)`（trusted host 內部 API）：simulator 自己執行對局，只把 Engine **已接受**的輸入以 `append(kind, input, stateVersion)` 追加到內部陣列（O(n)，不複製整個 entries / events），結束時 `build(finalState)` 產生一般、不可變的 `ReplayRecord`。`recordStep` 不變，仍是驗證參考。
- 筆數上限與 parser 一致（`maxEntries`，預設 10,000）：超過後拒絕追加、標記 overflow，`build` 回傳 `REPLAY_LIMIT_EXCEEDED` — 這是 **replay 問題**（`replayError`），不是對局結果。
- 每份 simulator replay 建立後立即以 `replayGame` 自我檢查（重新執行到相同終局）；Representative replay 由決定性重跑產生，重跑的結果 digest 必須與原結果相同。
- simulator 的 matchId 為 `<experimentId 前 64 字元>-<case index>`（≤ 256 字元，滿足 §9 的位元組上界前提）。
- 重播結果、Replay schema、`ENGINE_VERSION` 都不變。
- 取樣政策與隱私：見 `SIMULATOR_IMPLEMENTATION.md` §3；replay 是內部權威資料，不是公開 PlayerView。
