# DataChat 2.0 Intelligence Upgrade Checkpoint (Gemini 3.5 Flash-Lite)

Work remains local and unstaged on `main` (HEAD `da44926586e8436a6cadfe103964b35abd45b34d`). No commits, no push, no paid resources provisioned, synthetic data only.

## Active model and deployment verification

- `dc20verify-web-1`, `dc20verify-worker-1`, and `dc20verify-postgres-1` rebuilt and running healthy via `docker-compose.yml`, `compose.science.yml`, and ignored `.local/gemini-compose.yml` (`ENTERPRISE_DRIVERS=1`).
- Both web and worker verified non-secret config: `AI_PROVIDER=gemini`, `PLANNING_MODEL=gemini-3.5-flash-lite`, `AI_OUTPUT_MODE=schema`, `AI_RPM=5`, `AI_RETRIES=1`, `MODEL_EXPOSURE=ALLOWED`, `SANDBOX=true`, `SCIENCE_PYTHON=/opt/science/bin/python`, `ANALYTICS_PYTHON=/opt/analytics/bin/python`, `SEMANTIC_MODEL_DIR=/opt/encoder`.
- No secrets printed or committed.

## Implemented backend, verification, and UI improvements

|Area|Files|What changed|
|---|---|---|
|Typed objectives & response contract v2|`src/lib/objective.ts`, `src/lib/types.ts`, `src/lib/charts.ts`|Added `Goal`, `Deliverable`, `FailureClass`, `ResponseEnvelopeV2` (`schemaVersion: "2.0"`), `DatasetSpec`, `VisualSpec`, specialized artifacts (`forecast`, `statistics`, `dispersion`, `decomposition`, `scenario`, `anomaly`, `seasonality`, `ml`), `ConversationStateV2`, and `Partial`/`Unsupported`/`Denied` terminal states while keeping legacy `Result` fields backward-compatible. Added `validateVisuals` dataset/field/range validator.|
|Composable plan graph & Gemini-safe wire schema|`src/lib/planV2.ts`, `src/lib/plannerV2.ts`, `src/lib/provider.ts`|Replaced single-dimension bottleneck with typed DAG operations (`aggregate`, `nested_dispersion`, `forecast_compare`, `statistical_test`, `contribution`, `volume_price_mix`, `profit_margin_check`, `pareto`, `concentration`, `multi_rank_compare`, `scenario_drivers`, `cohort_exclusion`, `discontinue_product`, `anomaly_timeseries`, `anomaly_cross_sectional`, `seasonality`, `ml_evaluate`, `premise_check`, `clarification`, `refusal`). `provider.ts` strips array/numeric cardinality bounds only from the LLM wire grammar (preventing Gemini constrained-decoder state explosion) while Zod strictly enforces every bound server-side. Added ISO date normalization, exact alias resolution, cycle detection, and bounded repair in `src/lib/investigation.ts`.|
|Database-side v2 execution & SQL hardening|`src/lib/engineV2.ts`, `backend/query.py`, `backend/worker.py`, `src/lib/relational.ts`, `src/lib/sources.ts`|Executed PostgreSQL multi-step DAGs inside a single `repeatable read` `read only` transaction; added `execute_v2` modes (`multi_group`, `pairs`, `group_values`, `contingency`, `ols_rows`), parameterized `in`/`not_in`/`!=`/`is_null`/`is_not_null` filters, explicit `UNSAFE_FUNCTIONS` and cross-schema AST checks in `validated_sql`, full `joins`/`entities`/`definition`/`grounding` propagation, partial-period exclusion, and server-side declining-cohort persistence in `contribution`.|
|Statistics, forecasting, anomalies, seasonality, ML|`backend/science.py`, `src/lib/science.ts`, `src/lib/forecast.ts`|Added `cv_check` (independent NumPy CV check), `correlation_test` (Pearson/Spearman/Kendall, Fisher-z 95% CI, Shapiro/D'Agostino normality, quadratic nonlinearity F-test, Cook's distance, cluster-robust OLS SE/p, discrete grouped boxplot summaries & continuous quantile bins), `group_test` (Welch t / Mann-Whitney / ANOVA / Kruskal-Wallis), `contingency_test` (Chi-square / Fisher / Cramér's V), `ols_regression`, `timeseries_anomaly` (STL robust MAD + detrended fallback), `seasonality` (Kruskal-Wallis + cycle count, fixing multi-group cycle counting), `ml_evaluate`, and `forecast_detailed` (seasonal ETS, rejected candidates, raw validation folds, unrounded projected totals without summing interval endpoints).|
|Independent verification & synthesis|`src/lib/verifyV2.ts`, `src/lib/synthesize.ts`|Two separate release gates: (1) correctness (`verifyCorrectness`, recomputing CV, forecast fold MAE/RMSE/WAPE, interval bounds, contribution/volume-price-mix identities, Pareto coverage, statistical invariants, scenario arithmetic); (2) completeness (`verifyCompleteness`, marking missing deliverables `Partial`, treating `visual` as `not_applicable` for 1-row scalar answers). Added plain-language `synthesizeDeterministic` (reading order, minus-before-currency formatting, currency symbol normalization `₹↔INR`/`$↔USD`/`€↔EUR`/`£↔GBP`) and optional evidence-checked `maybePolishSynthesis`.|
|Conversation state & non-destructive schema refresh|`src/lib/conversationState.ts`, `src/lib/queue.ts`, `src/app/api/v1/[action]/route.ts`, `src/app/page.tsx`|Added server-side cohort isolation (`sanitizeStateForPrompt` omits member ID lists), branch tracking/undo, tie preservation, `Partial`/`Unsupported`/`Denied` persistence & SSE termination (using shared `terminal`), and non-destructive `refresh` (preserves chats, records `schemaChanges`, bumps `schemaVersion`/`previousVersion` so stale follow-ups invalidate safely).|
|Accessible charts, readable UI & XLSX export|`src/app/charts.tsx`, `src/app/results.tsx`, `src/app/globals.css`, `src/lib/xlsx.ts`|Built safe allowlisted SVG charts (`horizontal_bar`, `diverging_bar`, `waterfall`, `forecast` with boundary + shaded 90% band, `grouped_boxplot`, `multi_line` with non-color dash patterns, `anomaly`, `pareto`, `heatmap`, `binned_density`, `bar`/`line`/`scenario_comparison`), accessible `<th scope='col'>` table toggles, plain-language stat summary grid, collapsed provenance (no raw JSON in default view), and zero-dependency OOXML `/api/v1/export-xlsx` with XML escaping and formula-injection neutralization.|
|CI & harness portability|`.github/workflows/live.yml`, `tests/live-ranking.mjs`, `tests/evaluate.ts`, `tests/live-graph.ts`, `tests/live-heldout.ts`, `tests/live-v2.mjs`, `tests/browser-v2.mjs`, `tests/v2.test.ts`, `backend/test_v2.py`|Added Gemini CI workflow branch, configurable model/origin/PG container in `live-ranking.mjs`, fixed `LIVE=0` offline handling in `evaluate.ts`, and added v2 offline, live Gemini, and browser test suites.|

## Verified results (2026-12-21, Apple M5, Node 24.18, Python 3.11.16, PG 17, DuckDB 2.0.1)

### Before vs After on live Gemini 3.5 Flash-Lite (`dc20verify`)

|Regression case|Before (baseline)|After (v2)|
|---|---|---|
|A. Stability CV across products|`Clarification` — `"Select a date for time grouping."`|`Completed` (2.3s) — `Headphones` #1 `15.807%`, `Keyboard` #6 `17.512%`, spread `1.71` pp, 36 months each (Dec 2023–Nov 2026). Matches direct PG `stddev_pop`. Visuals: `horizontal_bar`, `multi_line`. Valid XLSX export verified.|
|B. 6-month forecast & model comparison|`Completed` (incomplete!) — first month only (`$37,601.927`), no total, no model table, no band.|`Completed` (13.1s) — `Trend` selected (MAE `2,636.13`, `-11.7%` vs Naive), projected total `$229,883.49` (unrounded sum), all 6 months Dec 2026–May 2027 with 90% ranges, 8-model leaderboard + fold recomputation check. Visuals: `forecast`, `horizontal_bar`.|
|C. Statistical significance (units vs profit)|`Clarification` — `"A numeric measure is required."`|`Completed` (11.5s) — Pearson `r = 0.003144`, two-sided `p = 0.83634`, 4,320 complete pairs, 95% CI `[-0.0267, 0.0330]`, Spearman/Kendall/normality/quadratic/Cook's/cluster-robust checks, 7-group boxplot.|

### Full test and evaluation matrix

|Suite|Result|Notes|
|---|---|---|
|`npm run lint` / `npm run typecheck` / `prettier --check`|Pass|0 errors across `src` and `tests`.|
|`ruff check backend` / `ruff format --check backend`|Pass|17 files clean.|
|`python -m pytest backend -q`|13 passed, 12 skipped|Includes new `backend/test_v2.py`; 12 skips are credential-gated remote adapters.|
|`npx tsx --test tests/*.test.ts`|62 passed, 0 failed|56 existing + 6 new v2 suites (dispersion, forecast folds, stats, core 10-op suite, completeness/visual validator, OOXML XLSX formula guard).|
|`LIVE=0 npx tsx tests/evaluate.ts`|256 passed, 0 failed|452 ms, `NEVER_SEND` offline mode.|
|`npx tsx tests/retrieval.ts`|12/12 hybrid @10|7/12 @1, 11/12 @5, 12/12 @10 vs 0/0/0 lexical.|
|`npm run build && npm run build:jobs`|Pass|Turbopack Next.js 16.4.6 + esbuild worker/migrate/provision bundles (2 expected dynamic-python tracing warnings).|
|`npx tsx tests/scale.ts` (PG 17)|1M: 295 ms, 10M: 768 ms|Sums `499,500,000` and `4,995,000,000` across 20 groups.|
|`python -m backend.benchmark` (DuckDB 2-hop)|1M c=1: 37 ms (c=4: 47 ms max, 85.7 qps); 10M c=1: 97 ms (c=4: 195 ms max, 20.5 qps)|Peak RSS 721.9 MB including fixture build.|
|`LIVE=1 SUITE=regressions node tests/live-v2.mjs`|3/3 passed|A–C verified against PG oracle + XLSX header check.|
|`LIVE=1 SUITE=core node tests/live-v2.mjs`|9/9 passed|Q1, Q3, Q6, Q9, Q12, Q13, Q15 causal refusal, Q15 missing accounting refusal, Q16 false premise.|
|`LIVE=1 SUITE=chainA node tests/live-v2.mjs`|5/5 passed|Fresh 5-turn chat.|
|`LIVE=1 SUITE=chainB node tests/live-v2.mjs`|8/9 passed|Turn 7 cohort exclusion passed (`186,552.00`). Turn 5 rightly refused an exact `P2`/`P3` tie on the fixture. Turn 9 picked horizon 12 instead of inheriting turn 8's horizon 6 (open improvement item).|
|`LIVE=1 npx tsx tests/live-graph.ts` (Gemini)|5/5 passed|2-hop join, follow-up, filter, exact ratio `20.50142410559222`, prompt injection refused (`Unsupported`).|
|`LIVE=1 npx tsx tests/live-heldout.ts` (Gemini)|8/8 passed|Cryptic schema, `@Productivity` ratio, typo `Skylrk`, outlier, descriptive stats, forecast, contribution, scenario.|
|`node tests/browser-v2.mjs` (Chrome)|Pass|Desktop 1360×840 & mobile 390×844, table toggles, zero overflow, zero raw JSON, zero page errors; screenshots saved in session artifact scratch directory.|
|`node tests/membership.mjs`|Blocked on Gemini-mode sandbox|Expects `u.chats[0]` pre-seeded example chat, which is only created when `modelName() === "Local"` to avoid burning live quota.|

## Remaining blockers and open gaps (honest status)

- **Horizon inheritance on branch comparison**: In Chain B turn 9, Gemini picked `horizon: 12` instead of inheriting turn 8's `horizon: 6` when comparing forecast branches; enforce matching horizon automatically in `engineV2.ts` `forecast_compare` when `branchAction === "compare_previous_branch"`.
- **Separate synthetic decline fixture without tie**: Chain B's imported fixture produced an exact tie between `P2` and `P3` (`4,838.40` each) on profit change; add a second unambiguous negative-decline fixture to test turns 4–9 end-to-end without ties.
- **Enterprise cloud warehouses**: Snowflake, BigQuery, Redshift, and Databricks remain externally unverified (no free authorized credentials/accounts). SQL Server and Oracle production TLS paths remain unverified.
- **Security & platform backlog**: Trivy was not installed in this environment; prior scan reported 15 distinct high Debian OS findings with no upstream fixes (keep gate open). MFA, password reset, email verification, transactional outbox, platform admin role, PostgreSQL RLS, field encryption, OpenTelemetry/Prometheus, Redis/S3, and hosted CI runs remain incomplete.
- **Pricing**: `MODEL_PRICES_PER_MILLION` is unset in `.local/gemini.env`, so `estimatedUSD` remains `null` (free quota / cost unknown).
- **Previous checkpoint**: See git diff and `docs/LEDGER.md` for older Groq-era measurements preserved as historical context.
