# Phase 2 互動原型

單一 HTML 檔：`dist/paper-tactics-prototype.html`，直接用瀏覽器打開即可（離線可用）。

- 這是**設計原型**，不是產品程式碼。它打包正式引擎（`src/game`，Ruleset v1.3），所有合法操作、預覽與勝負都由引擎判定。
- 規格與操作說明：`docs/UI_PROTOTYPE_SPEC.md`；設計系統：`docs/DESIGN_SYSTEM.md`；Phase 3 交接：`docs/PHASE3_FRONTEND_HANDOFF.md`。
- 入口：主畫面（流程 A / F）；審查用「原型導覽」`#/review`（全部情境、設計系統、畫面流程、開發者沙盒預留頁）。

## 重新建置

```
npm run design:build          # = npx tsx design/prototype/build.ts
npm run design:typecheck      # 原型自己的 tsconfig（含 DOM）
npm run design:check          # 騎兵 v1.4-playtest 回歸（真引擎）
python3 design/screenshots/v2_acceptance.py  # V2 / V2.1 實際操作驗收（28 項）
python3 design/screenshots/v21_deliver.py    # V2.1 受影響畫面與影片 → design/screenshots/v2.1/
python3 design/screenshots/capture.py   # 105 張 PNG → design/screenshots/png（需 playwright + Chrome）
python3 design/screenshots/record.py    # MP4 / GIF → design/screenshots/video（另需 ffmpeg）
```

建置會：(1) 檢查卡牌文字的張數 / AP 與 v1.3 一致；(2) 以 fontTools 子集化 Noto Serif CJK TC Bold（SIL OFL 1.1；沒有 python 時使用 `assets/serif-subset.woff2`）；(3) 用 esbuild 打包並內嵌 CSS / JS / 字型。

## 檔案

| 檔案 | 內容 |
|---|---|
| `src/anim.ts` | 事件驅動動畫（`Stage`：投影事件 → 佇列 → Presentation State）與時間常數 `TIMING` |
| `src/showcase.ts` | Animation Showcase 的 33 個示範（`#/animations`） |
| `src/authority.ts` | 原型的「權威端」：唯一持有 MatchState；對外只給 PlayerView、合法動作、投影事件、試算預覽、AI 決策 |
| `src/scenarios.ts` | 39 個固定情境（引擎測試建構器建立並驗證） |
| `src/cards.ts` | 多步驟卡牌宣告（由合法動作列表推導每一步） |
| `src/main.ts` | 所有畫面與互動 |
| `src/text.ts` | 中文文案（卡牌文字依 CARD_CATALOG） |
| `src/styles.css` | 設計系統 token 與元件樣式 |
