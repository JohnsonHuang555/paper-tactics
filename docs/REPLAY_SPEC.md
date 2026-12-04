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

## 2. API
| API | 說明 |
|---|---|
| `startReplay(rules, {matchId, seed})` | 建立對局與空紀錄（trusted host） |
| `recordStep(rules, session, kind, input)` | 套用輸入；只有成功時才附加 entry |
| `serializeReplay(record)` | canonical JSON（key 排序、無空白）：相同對局 → 相同位元組 |
| `parseReplay(text)` | JSON + 嚴格結構驗證 |
| `replayGame(recordOrData, rules)` | 驗證版本 → 從 `(matchId, seed)` 重建 → 逐一重新執行 → 比對 |

## 3. 驗證流程（`replayGame`）
1. **結構**（`REPLAY_MALFORMED`）：欄位剛好、型別正確、seed 為 uint32、entries 為稠密陣列且 `stateVersion = index + 1`、final 合法。
2. **版本**（`REPLAY_VERSION_MISMATCH`）：schema、engine、engineVersion、rulesetVersion、engineRandomVersion 都必須與目前 Engine 相同。**不相容版本明確拒絕**，絕不以新規則重播舊紀錄。
3. **重新執行**：`createMatch(matchId, seed)` 後依序套用每個 entry；任何被拒絕的 entry → `REPLAY_ILLEGAL_ENTRY`（附 `entryIndex`）；版本不符 → `REPLAY_MISMATCH`。系統 Command 的身分（matchId / 階段 / 回合）由正常的 Engine 檢查驗證；玩家 entry 若偽造成系統 Command 會被拒。
4. **終局比對**：重新計算的 `final`（版本、階段、結果、digest）必須與紀錄完全相同，否則 `REPLAY_MISMATCH`。
5. 棋盤、HP、勝負、卡牌、RNG 狀態都來自重新執行，**從不**信任紀錄宣稱的值。`replayGame` 不修改輸入。

## 4. 決定性保證
相同 Replay → 相同最終 `MatchState`（含 RNG 狀態、牌庫、手牌、版本）、相同完整事件序列、相同結果（測試以位元組比較）。

## 5. 相容性
- `ENGINE_RANDOM_VERSION = 2`：牌庫串流、卡牌 ID 串流（Phase 1B.1）、Phase 1C 新增的先手串流與佈陣 unit id 串流（獨立 salt，不改變任何既有輸出；之前沒有任何正式 Replay，因此不升版）。
- 任何改變重播結果的 Engine 行為變更，都必須遞增 `ENGINE_VERSION` 或 `engineRandomVersion`；舊紀錄將被明確拒絕。
- 歷史 Replay 遷移、公開分享、資料庫儲存、索引、觀戰服務：不在本階段範圍。

## 6. 測試
`tests/game/replay/replay.test.ts`：完整對局（秘密佈陣、手動自動補足、鎖定、佈陣超時、亮陣、固定 seed 隨機戰鬥含回合超時，至 FINISHED）序列化 → 解析 → 重播完全相同；同 seed 位元組相同、不同 seed 不同；竄改結果 / digest / 版本 / 佈陣輸入被偵測；插入非法 entry 在正確 index 被拒；SYSTEM 改成 ACTION 被拒；5 種版本不相容；7 種結構錯誤；不修改輸入。`tests/game/regression/match-scenarios.test.ts` 的 6 個情境也全部重播比對。
