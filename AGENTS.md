# Sekai Border（Sekai Archive 資料層爬蟲）

## Project goal

Sekai Archive 的資料層：Cloud Run 上的私有服務，每 5 分鐘由 Cloud Scheduler 觸發，從 hisekai.org
抓《Project Sekai》台服活動榜線寫入 Supabase；活動結束後抓最終榜線、結算並壓縮期中曲線。
所有對 Supabase 的寫入都由本專案獨占（網站只讀）。四個子專案中的第 1 個（資料層）。

## Stack

- Language: Node.js >= 22（ESM，無 TypeScript）
- Runtime: 裸 `node:http` 伺服器（`src/server.js`），只接受 `POST /run`；Cloud Run（私有，Scheduler OIDC）
- Datastore: Supabase（PostgreSQL 17）—— `sekai_border_events`、`sekai_border_rankings`、
  `sekai_border_series`、`sekai_border_model`、`sekai_border_forecasts`、`sekai_border_top100`、相容 view `sekai_border_current_report` / `sekai_border_daily_report`；schema 以 `supabase/migrations/*.sql.tmpl`
  渲染（`{{schema}}` = public | test）後用 Supabase MCP 或 SQL editor 套用，不走 supabase CLI
- Deps: `@supabase/supabase-js` 釘 2.118.0、`dotenv`
- Build/run: `node index.js`（伺服器）、`node index.js --once`（跑一輪）；`.env` 帶
  `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_SCHEMA`（見 README）
- Test: `npm test`（單元，`node --test`，不碰網路）、`npm run test:integration`（真 Supabase 的 `test` schema，
  只在 `SUPABASE_SCHEMA=test` 下跑，需要 `SUPABASE_ANON_KEY`）

## File layout

- `index.js` — 進入點：`loadEnv` → `--once` 或 `createServer`
- `src/` — `validate.js`（上游驗證、去個資）、`state.js`（純函式狀態機）、`constants.js`、`fetch.js`（請求閘門／逾時）、
  `db.js`（唯一碰 supabase-js）、`finalize.js`、`metadata.js`、`run.js`（單輪編排）、`server.js`、`env.js`、`log.js`、`errors.js`、
  `forecast/`（榜線預測：序列、推論、訓練）
- `scripts/` — `backfill.js`（已結束活動回填）、`migrate-legacy.js`（舊表搬一期）、`confirm.js`、`render-sql.js`、
  `record-fixtures.js`、`train.js`（訓練）、`backtest.js`（回測）、`series-from-backup.js`（補序列）、
  `load-raw.js`／`capacity-model.js`／`capacity*.sql`（容量量測）
- `supabase/migrations/` — `0001_sekai_border.sql.tmpl`（表、觸發器、結算函式、view、RLS/grants）、`0001b_exec_sql`（遷移）、
  `0001c_rollback_export`、`0001d_legacy_freeze`、`0002_forecast`、`0003_purge_main_dup`（階段二主榜，需 `--set purge_event_ids=`，不可重跑）、
  `0005_top100`、`0006_drop_legacy`（拆舊表，只套 public，不可套 test）、各自的 `*_rollback`、`test_only_helpers.sql`（只套 test）
- `supabase/legacy/` — 舊 view 定義逐字匯出（2026-10-16），相容 view 的對照基準
- `test/` — 單元測試、`test/integration/`（真 DB）、`test/fixtures/`（錄製的上游回應，玩家欄位只留 rank/score）
- `docs/superpowers/specs/` — spec（權威）
- `docs/superpowers/plans/`（只留本機，不進 git）— 實作計畫、容量實測；`2026-10-16-data-layer.md` 的 Task 8 = 正式環境 runbook

## Project-specific constraints（禁區與硬規則）

- `node index.js`、`node index.js --once`、`scripts/backfill.js`、`scripts/migrate-legacy.js` 都會打真實 hisekai.org
  並寫入 `SUPABASE_SCHEMA` 指定的 schema；`public` 就是正式資料。測試與演練一律 `SUPABASE_SCHEMA=test`，
  對 `public` 的執行只在 Task 8 runbook 規定的步驟、由 user 親自跑。
- `SUPABASE_SERVICE_ROLE_KEY` 只存在於 Cloud Run 環境變數與本機 `.env`（gitignore、mode 600）；不得寫進任何檔案、log、
  fixture、commit。log 與錯誤細節不得含上游回應裡的玩家欄位（`src/validate.js` 的 `safeDetail` 是唯一出口）。
- Supabase 專案與其他資料共用：schema 變更只透過 `supabase/migrations/*.sql.tmpl` 渲染後套用，每個物件對
  PUBLIC/anon/authenticated 先 revoke 再 grant；`test` schema 外的 DDL 由 user 確認後執行。
- `supabase/legacy/` 是舊 view 的逐字匯出，不得手改；要更新就用 `pg_get_viewdef` 重新匯出（spec §3.3 的對照基準）。
- 上游契約硬編碼在 `src/validate.js`、`src/fetch.js`、`test/fixtures/`：改欄位名前先對照真實回應（`npm run record-fixtures`），
  勿臆測；`isEventAggregate` 恆為 false，不得拿來當結算條件（2026-10-16 實測）。

Only never-edit paths above (any edit is wrong: applied migrations, raw source files) are mirrored in `kit.toml [protected]` (the PreToolUse hook blocks every edit); a rule about how to change a file stays prose here.
