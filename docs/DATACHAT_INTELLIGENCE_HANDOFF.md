# DataChat 2.0 implementation brief for the next coding session

## Start here

**Implement this proposal in the existing local repository.** Begin with a read-only audit, then proceed through implementation and verification without stopping at a plan, a demonstration, or the three example fixes. Work locally. Do not push, publish, deploy externally, create paid resources, or spend money. Preserve the current working tree, including untracked source, tests and migrations. Ask only for genuinely missing permissions, credentials, infrastructure, or consequential decisions.

The desired outcome is an analyst that can investigate unfamiliar questions, perform the right calculations, explain the result in plain language, and choose useful charts. A user should be able to understand and check the answer without opening raw JSON. Keep the frontend small. Most of the work belongs in the backend.

This is an implementation proposal and handoff. The architecture and acceptance tests below are work to do. Prior measurements are explicitly labeled. Do not treat this document as proof of implementation.

### Repository and operating constraints

- Existing checkout on this machine is `/Users/surya/DataChat 2.0`. Last observed HEAD was `da44926586e8436a6cadfe103964b35abd45b34d` on `main`. Extensive work exists outside that commit. Inspect `git status --short`, `git diff`, and untracked files first. Do not reset, clean, stash, replace the checkout, or roll back to that SHA.
- Read `docs/CONTRACT.md` in full, `docs/LEDGER.md`, `docs/RESUME.md` and `IMPLEMENTATION_STATUS.md`. The original 95-section contract remains mandatory. This document expands the intelligence, verification, conversation, synthesis and visualization requirements, especially sections 10–51 and 76–85. Preserve the security, operations, deployment and delivery requirements too. Use the latest explicit user instructions when older documents disagree.
- Also inspect `API.md`, `INTELLIGENCE_ENGINE.md`, `DATABASE_ADAPTERS.md`, `SECURITY.md`, `EVALUATION.md`, `BENCHMARKS.md`, `docs/LIVE_RESULTS.json`, `docs/RETRIEVAL_RESULTS.json` and `docs/IMAGE_SCAN.md`. Audit the implementation against them. Some documents describe earlier builds.
- **Current active model is Gemini 3.5 Flash-Lite**, identifier `gemini-3.5-flash-lite`, provider `gemini`. This supersedes earlier Groq instructions for development. Local web and worker were switched via ignored `.local/gemini.env` and `.local/gemini-compose.yml`. Confirm the active provider, model and capability settings without displaying any secrets. Never concatenate Groq and Gemini secret overrides. The example env file and historical scripts can still default to Groq.
- Budget is **₹0**. Use only authorized free quota and synthetic data for external inference. Verify the account is eligible before additional evaluation. If free use cannot be established, continue local work and mark live verification pending. No paid fallback. Never paste, print, commit or put credentials in logs, prompts, browser bundles, reports or command arguments. Previously shared keys should be rotated privately. Do not provision external accounts.
- Keep OpenAI, Gemini, Groq, OpenRouter and Ollama configurable behind a provider-neutral interface. Switching provider and model must not require application logic edits. Keep local execution available. Clearly describe its capability limits.
- Follow applicable `AGENTS.md` instructions. Use Impeccable for frontend work if available. Preserve the existing design system and chat workflow. Check desktop, mobile, accessibility, loading, empty, partial and error states. No unrelated redesign.
- No hardcoded answers, special cases tied to these questions, mandatory industry vocabularies, mock production tools, TODO implementations, silent requirement removal, weakened assertions or fabricated results. Preserve passing functionality.
- Maintain a requirement ledger with classification (implemented, incomplete, missing, defective or unverified), files, verification method, actual results, blockers and next step. Work through contract section 90 in order, integrating the work packages below into the matching phases. If interrupted, save exact continuation instructions. Re-audit the original contract and this brief before claiming completion.

## 1. What is wrong today

The current system can produce a correct number yet fail the task. Its planner maps natural language to a small set of typed operations. The executor computes results and builds sentences from switch branches. A successful return commonly becomes `Completed` even when the requested interpretation, comparison or visualization is absent.

| Inspect | Observed limitation | Required outcome |
|---|---|---|
| `src/lib/types.ts`, `planner.ts` | One principal dimension and measure per elementary plan. A secondary field changes meaning between operations. | Typed sets of measures, dimensions, time axes, intermediate datasets and requested outputs. |
| `src/lib/workflow.ts`, `investigation.ts` | Dependencies mostly bind a unique leading category. Optional review previews a few rows and cannot substitute for complete calculations. | A validated dependency graph, reusable results, iterative evidence gathering and explicit coverage checks. |
| `src/lib/engine.ts`, `backend/query.py` | Single-group assumptions, special-case contributions, limited derived expressions and fixed answer sentences. | Composable database-side transformations, separate calculations, verification and response generation. |
| `src/lib/forecast.ts`, `backend/science.py` | Useful backtesting exists. The answer uses the first future point. Some analytical tasks have no corresponding tool. | Full forecast artifacts, comparisons, statistical inference and method-specific diagnostics. |
| `src/lib/grounding.ts` | Some values are checked by matching rendered numbers. The forecast claim covers only horizon one. | Typed evidence for every substantive claim, every requested horizon and all chart data. |
| `src/lib/queue.ts`, `rankedFollowup.ts` | Recent verified ranking can be reused. Long chains, multiple cohorts, exclusions and scenario branches remain fragile. | Permission-checked references to prior results, context changes and reproducible branches. |
| `src/app/results.tsx` and result types | Mostly line or bar by time grain, one series, scalar tables, stats and comparisons in JSON or collapsed details. | Multiple appropriate, accessible visuals, readable tables, conclusions, uncertainty and source evidence. |
| `tests/browser.mjs` and evaluation scripts | A matching phrase or correct first result can pass while requested outputs are absent. | End-to-end assertions for every requested deliverable and the visible answer. |

The screenshots showed three different faults. The first lacked a suitable computation path. The second computed enough data but exposed too little. The third returned a descriptive statistic for an inferential question. A stronger model alone cannot resolve these constraints. Retain the existing typed, read-only execution boundary, numerical controls, working adapters and verified ranking behavior.

## 2. Mandatory regression cases with independently checkable evidence

Use these as acceptance examples. Generate independent truth from the specific test database. The historical sample used 4,320 synthetic observations over 36 months from December 2023 through November 2026. Sample generation depends on the date. Never bake these numbers, dates, labels, source names or question text into application logic. Freeze time in reproducible tests or derive the expected dates from the fixture.

### A. Stability across products

> Calculate the coefficient of variation of monthly revenue for each product and rank them by stability.

The app responded “Select a date for time grouping.” The sample has one applicable order date. The date guard is real, but the failed plan was not persisted, so do not claim to know its exact contents.

Required behavior

1. Resolve the measure, product dimension and applicable time field. State the chosen date, source period, completeness policy and definition of stability. Clarify only materially competing interpretations.
2. Aggregate revenue by product and calendar month first. Then compute observation count, mean, standard deviation and CV for each product across its monthly totals. Do not calculate CV across individual sales rows.
3. For the full observed population use `100 × population SD / mean` for positive means. Explain alternate sample conventions where relevant. Treat zero or near-zero means, negative means, missing months, refunds, sparse history and partial months explicitly. Never silently equate absent observations with zero sales.
4. Sort ascending by CV. Handle ties and disclose whether the comparison uses common months. Show the ranking, magnitude of differences, month counts and the fact that low variability is distinct from high revenue.
5. Present a sorted horizontal percentage bar chart and a readable table. If useful, add comparable trend small multiples or box plots of monthly totals. Explain that trend and seasonality can influence raw variability.

Historical result independently computed in PostgreSQL, using population SD and 36 months per product

|Rank|Product|CV|
|---:|---|---:|
|1|Headphones|15.807%|
|2|Camera|16.031%|
|3|Speaker|16.088%|
|4|Mouse|16.114%|
|5|Monitor|17.139%|
|6|Keyboard|17.512%|

The spread is about 1.71 percentage points. Do not imply a statistically proven stability difference from a descriptive ranking.

### B. Six-month forecast and accuracy comparison

> Forecast revenue for the next six months and compare the accuracy of different forecasting models.

The saved result contained six forecasts and eight candidate scores. The visible sentence named the winning model and the first month only. The historical line chart showed future points but no model comparison and no visible uncertainty band.

A complete answer should lead with the horizon, projected total when additive, selected model, reason for selection and meaningful uncertainty. Show all six dates and values with intervals, historical coverage, comparison against a naive baseline, relevant assumptions and reliability limitations. Use plain-language metric explanations, a forecast chart with a clear forecast boundary and uncertainty band, and an ordered comparison table or error chart. Never sum interval endpoints to create a total interval.

Historical saved output, verified by inspecting the stored artifact

|Month|Projected revenue|
|---|---:|
|Dec 2026|37,601.93|
|Jan 2027|37,886.72|
|Feb 2027|38,171.52|
|Mar 2027|38,456.31|
|Apr 2027|38,741.11|
|May 2027|39,025.90|
|Total from unrounded values|229,883.49|

|Candidate|MAE|RMSE|WAPE|Empirical interval coverage|
|---|---:|---:|---:|---:|
|Linear trend|2,636.13|2,945.59|7.41%|76.92%|
|ARIMA|2,901.95|3,578.29|8.16%|87.18%|
|Theta|2,965.28|3,564.61|8.34%|82.05%|
|Naive|2,985.54|3,658.03|8.39%|79.49%|
|Smoothing|3,072.93|3,730.20|8.64%|69.23%|
|Moving mean|3,343.21|3,977.18|9.40%|79.49%|
|ETS|3,537.87|4,307.71|9.95%|89.74%|
|Seasonal naive|4,078.37|4,082.80|11.47%|69.23%|

The moving-mean RMSE above corrects the earlier chat transcription. Trend reduced MAE by about 11.7% versus naive. Its historical intervals covered 30 of 39 evaluated outcomes, below the nominal 90% target. Explain the distinction between point accuracy and interval reliability. These are recorded model outputs, not independent future ground truth. Recompute validation errors independently from stored fold predictions. Improved methods may select a different winner.

### C. Statistical significance

> Is there a statistically significant relationship between units sold and profit?

The app returned Pearson correlation alone. Independently checked historical values were 4,320 complete pairs, seven distinct unit quantities, Pearson `r ≈ 0.003144` and conventional two-sided `p ≈ 0.83634`. At 5%, there is no statistically significant evidence of a **linear** association under the ordinary independent-pairs assumptions. This does not prove independence or exclude nonlinear relationships. Repeated customers and time dependence can invalidate those assumptions. Sample data are synthetic.

Return the test, effect size, pair count, interval when valid, null hypothesis, significance level, p-value, plain-language conclusion, practical interpretation, exclusions and limitations. Check independence, distribution, influential observations and group structure. Consider a robust or clustered analysis when justified. Explain why a method was chosen or why inference cannot be supported. Show profit distributions for the seven unit quantities with group counts. For continuous variables use a suitable scatter, hexbin or binned plot. One correlation number cannot supply the graph. Compute a separate bounded, permission-checked visualization dataset.

## 3. Proposed implementation work packages

### 3.1 Establish the baseline and output obligations

- Reproduce A–C through the real application API, queue, worker and provider using an isolated synthetic workspace. Preserve sanitized versions of the question, authorized catalog version, interpreted goal, chosen steps, bound parameters or safe summaries, aggregate results, validation outcomes, final response and rendering. Do not capture secrets, protected raw data or hidden model reasoning.
- Extract a typed goal before building the plan. Record the metric definitions, observation grain, comparison groups, time semantics, required computations, requested explanation, visual or export preferences, confidence requirements and ambiguity. Give each required deliverable an ID and a machine-checkable completion condition.
- A forecast plus accuracy comparison requires two separately checked deliverables. A significance question requires an actual test and interpretation. A stability ranking requires per-entity monthly totals, variability and ordering. Validate that the goal preserves the original question. A model dropping a clause during planning must be detectable.
- Distinguish missing information, forbidden access, unsupported computation, incompatible data, resource exhaustion, provider errors and internal planning failures. Use clarification only for questions the user can meaningfully resolve. Attempt a bounded repair with corrected metadata when safe. Tell the user precisely what remains unresolved.

### 3.2 Give the engine a richer semantic model

- Extend the current hybrid index and approved relationship graph. Store grain, keys, cardinality, null semantics, measures, units, currencies, dimensions, valid date roles, time zones, business calendars, applicable aggregations, additivity and definition versions. Keep hypotheses separate from confirmed definitions. Use evidence and uncertainty for each inference.
- Combine authorized metadata, comments, safe profiles, lexical and vector retrieval, graph traversal, entity lookup and business terminology. Retrieve competing candidates. Expand retrieval if the first context is insufficient. Keep every required bridge key and mandatory predicate. Avoid silently mapping ambiguous names to business concepts.
- Verify composite keys, fan-out, orphan rates, bridge tables, slowly changing records and ownership of measures. Preserve root grain. When needed, preaggregate separate fact tables to a compatible grain before joining. Detect many-to-many multiplication and ambiguous paths before releasing totals.
- Support managed metric formulas, aliases, filters, date semantics, version, owner, scope, null policy and allowed dimensions. Calculate ratios of sums and weighted quantities at the correct level. Preserve non-additive counts and semi-additive balances. Invalidate stale plans, embeddings and derived results safely on schema, definition or permission changes.

### 3.3 Implement composable planning and execution

Replace the single-operation bottleneck with a typed, versioned graph of operations. A plan specifies what to compute. Only trusted application code may validate and execute it. Permit simple requests to stay simple. Select a tool because its inputs and output semantics match the objective.

Each node should declare its ID, tool and version, input artifacts, dependencies, output schema and grain, typed arguments, security scope, preconditions, estimated cost, verification rules and deliverable IDs. Validate references, types, cycles, units, date compatibility, cardinality and resource budgets before execution. Track actual work including metadata, controls, retries and model calls.

Support at least these composable capabilities:

|Capability|Required behavior|
|---|---|
|Relational analysis|Filter, join, group by multiple fields and time buckets, aggregate multiple measures, perform nested aggregation, pivots, window functions, ranks, percentiles, rolling calculations, period alignment, cohorts, exclusions and set comparisons.|
|Derived metrics|Use a typed arithmetic expression tree, named inputs and explicit units. Check denominators, signs, accounting identities, precision and null handling.|
|Diagnostics|Detect changes, select relevant periods, find contributing groups, quantify effects, check residuals, inspect competing explanations and separate observations from causal hypotheses.|
|Statistics and ML|Use real statistical libraries and validated tools for distributions, association, significance, uncertainty, outliers, segmentation and predictive tasks required by the contract.|
|Forecast and scenarios|Return typed forecast, evaluation and scenario artifacts. Reuse verified series and assumptions. Compare branches on identical scopes and dates.|
|Verification and presentation|Run independent controls, reconcile findings, build approved chart data, synthesize answers and audit coverage before release.|

Example execution paths, to be generated from meaning and data rather than matched to prompt text

- Stability → resolve grain → product × month totals → validate coverage → per-product summary → normalized dispersion → rank → independent recomputation → chart and table.
- Decline → monthly totals → select largest comparable negative change → retrieve the same two periods by candidate dimensions → reconcile contributions to overall change → investigate largest contributors → report evidence and unknowns.
- Lost customers → rank by the specified metric in the baseline period → persist a permission-scoped cohort → recompute baseline and exclusion branch → reconcile differences → compare model forecasts over identical horizons.

Allow the engine to inspect intermediate evidence, refine the plan, add relevant tools, and stop when the objectives are met or a justified limit is reached. Avoid a fixed six-step ceiling. Use configurable deadlines, concurrency, query cost, model calls, memory, rows, bytes and token limits. Keep independent branches parallel where safe. Support cancellation through database and model clients, idempotent retries, checkpoints and worker recovery. Avoid repeatedly running the same invalid plan.

Preserve existing TypeScript and Python behavior while deciding service boundaries. Respect contract section 5. Document any justified alternative to the recommended stack. Use a single authoritative schema per boundary with generated or validated equivalents across languages. Do not split functionality across duplicate, inconsistent implementations. Version migrations and preserve existing conversations and exports.

### 3.4 Database-side computation and scale

- Extend both the sample/CSV PostgreSQL path and registered SQLAlchemy adapters. Test equivalent results across paths. Support parameterized CTEs, grouped subqueries, window operations, date buckets, filters and controlled aggregates. Use dialect capability checks, identifier allowlists, AST validation, read-only roles, timeouts and policy enforcement for every step including repair and verification.
- Push large scans, joins, filtering, grouping, ordering and statistics into the database when supported. Avoid unindexed transformations in filters where range predicates are possible. Inspect estimated query cost and bytes when available. Use one consistent read snapshot when feasible. Detect or disclose drift between snapshots.
- Compute complete rankings, contributions, quantiles and tests before display limits. Use bounded, authorized aggregate artifacts for downstream Python computation. Stream or page appropriately. If an exact computation exceeds safe limits, explain the tradeoff before returning an approximation. Never silently truncate a population.
- Keep model payloads limited to authorized metadata, scoped typed summaries and validated evidence. Never send full datasets, secrets, raw connection strings or unrestricted cell values. Treat questions, labels, metadata, comments and returned text as untrusted data. Do not execute arbitrary model-generated Python, HTML, JavaScript or unchecked SQL.
- Keep an audit trail of aggregate counts, data transferred, execution plans or safe fingerprints, model use, timing and errors. Cache only within the correct organization, permission set, source version, data freshness and metric definition. Reauthorize on every reuse.

### 3.5 Statistical, diagnostic and predictive intelligence

1. **Descriptive statistics.** Calculate group-level and observation-level statistics at the requested grain. Include denominators, missingness, robust dispersion, quartiles, weighted summaries and appropriate population or sample conventions. Support nested summaries over grouped values.
2. **Inference.** Distinguish correlation, significance, prediction and causation. Choose suitable methods for numeric, ordinal and categorical inputs. Support appropriate t, rank, proportion, contingency, permutation and regression analyses. Check sample adequacy, independence, clustering, repeated measures, multiple comparisons, constant columns and zero variance. Report effect sizes and assumptions. Avoid declaring practical value from significance alone.
3. **Anomalies and diagnostics.** Distinguish cross-sectional outliers from seasonal time-series anomalies. Use trend and seasonality where justified, expose expected versus observed values, magnitude, threshold and method, and handle sparse groups. For revenue decomposition specify how volume, price, mix and interactions are allocated. Reconcile all components. Label associations and plausible explanations appropriately.
4. **Forecasting.** Detect missing or incomplete periods, seasonal structure, intermittent demand, breaks and outliers. Compare valid methods with appropriate baselines on common rolling origins and horizons. Keep preprocessing within training folds. Store origin, horizon, actual, prediction and error. Reject failed or nonconvergent fits with a recorded reason. Report MAE, RMSE, WAPE and MASE where defined, per-horizon errors, calibration and empirical coverage. Label selection scores separately from untouched holdout performance. Prefer simpler methods on justified ties. Provide fallback and insufficient-history behavior. For grouped series consider coherent totals.
5. **Scenarios.** Use explicit driver equations and assumption sets. Separate volume effects from unit economics. Example under constant mix and no other changes, a 20% volume increase and 10% decrease in profit per unit give `1.20 × 0.90 = 1.08` times baseline total profit. Describe negative or zero baseline semantics correctly. Ask for missing assumptions where they materially affect results. Distinguish hypothetical projections from actual observations and forecasts.
6. **ML.** Validate target availability, leakage, split strategy, baselines, imbalance, eligible features, quality and generalization. Require meaningful evidence before claiming predictive ability. Do not infer churn reasons, advertising effects or customer intent without supporting data.

### 3.6 Conversation state

Persist a structured history of verified findings, references, selected groups, filters, date windows, definitions, entities, user corrections, assumptions and active branches. Keep history isolated by tenant, member, conversation and source. Revalidate access, row policies and source versions before resolving references. Keep identifiers, membership lists and excluded cohorts server-side. Avoid placing previous sensitive rows into prompts.

- Resolve “that”, “those three”, “same period”, “the leading region”, “exclude them”, “undo that” and “compare both” against explicit result references. Preserve each unaffected constraint. Track which prior result supplied each binding.
- A display limit should not become a permanent filter on the next breakdown. Preserve runner-up evidence for ties. Support references to sets, not just a single first result. Prevent re-ranking the comparison year when a user refers to the original winners.
- Clarify ties, ambiguous pronouns, changes of metric or incompatible time ranges when necessary. Distinguish “last year” from the preceding 12 months. If the user asks for a decline where none exists, say so and do not invent a declining member.
- An interrupted or failed turn must not silently overwrite verified context. Retain unresolved intent for clarification. Summaries may assist retrieval but cannot override source evidence.

### 3.7 Independent verification and response synthesis

Introduce two different release checks.

**Correctness check.** Each quantitative claim needs a stable reference to an authorized result cell, series, calculation or statistical test. Record scope, unit, population, time range, method, precision, source snapshot and verification status. Use independent SQL controls, alternative aggregations, independent statistical routines and reconciliation identities where appropriate. Verify filters, population completeness, ties, extrema, signs, date alignment, join multiplicity, forecast coverage and intervals. Never treat a second model agreeing with the first as independent numerical proof.

**Completeness check.** Compare the original objective and each requested deliverable with the verified artifacts and the actual user-visible answer. A correct first forecast point does not cover six months. A coefficient does not cover statistical significance. A hidden JSON score object does not present the requested comparison. If material items are missing, attempt a targeted repair, otherwise return an explicit partial result or precise reason. Never mark an incomplete answer as fully completed.

Implement a separate synthesis stage. For complex questions the model may organize verified findings, explain uncertainty and select meaningful comparisons using a strict structured response. Supply only authorized evidence and permitted summaries. Let the server format quantitative values from evidence references. Independently reject invented values, units, rankings, explanations or causal claims. Provide a deterministic evidence-based fallback that still covers the question when synthesis is unavailable. Do not let a provider failure silently redirect data elsewhere.

Prefer the following reading order, adapting length to the question:

1. Direct answer in plain language, including the key number and scope.
2. Findings that change the interpretation, with evidence.
3. The most useful chart or table next to the finding it supports.
4. Comparisons, uncertainty, assumptions and limitations relevant to the decision.
5. Expandable methodology, source freshness, execution provenance and export options.

For a single total, one sentence can be enough. Avoid generic advice, repeated measures, unformatted floats, invented currencies and boilerplate. Explain technical terms on first use. Distinguish percentages from percentage points. Do not expose private model reasoning.

### 3.8 Versioned response and visualization contract

Design and implement a typed response schema, with backward-compatible readers for historical results. Exact identifiers may change. Required semantics include:

|Component|Required information|
|---|---|
|Envelope|Schema version, conversation, message and execution IDs, status, source and freshness, timing and usage.|
|Objective coverage|Each requested deliverable, state, artifact IDs, verification result and reason for any gap.|
|Findings|Direct conclusion, structured statements, evidence references, assumptions, warnings, uncertainty and limitations.|
|Datasets|Authorized typed columns, units, observation grain, sort, scope, row count, exactness, truncation or sampling disclosure and safe access reference.|
|Visuals|Chart type, dataset reference, field mappings, series, units, scale, sorting, annotations, alternative text and table equivalent.|
|Specialized results|Forecast dates and bands, model scores and validation folds, statistical test details, anomaly evidence, cohorts and scenario assumptions.|
|Provenance|Verified operations, sanitized query fingerprints, controls, result references and permitted exports.|

Represent queued, working, completed, partial, clarification, unsupported, denied, failed, expired and cancelled states with clear semantics. Reconcile these states across persistence, lease logic, progress streaming, chat history, exports and UI. Never persist a fabricated successful response to satisfy a schema.

The backend should produce validated visual specifications. The frontend should render them through a safe allowlisted library or components. Do not accept executable code or arbitrary URLs. Never assign a chart solely by time grain. Select the smallest set of visuals that actually answers the question.

|Question or data shape|Preferred presentation|
|---|---|
|Single value|Formatted value, unit and period. No unnecessary chart.|
|Ranked categories or stability|Sorted horizontal bars, values, denominator and accessible table.|
|Trend and seasonality|Time line, aligned small multiples or seasonality heatmap.|
|Parts of a whole|Stacked bars or cumulative Pareto curve when meaningful.|
|Contribution to change|Waterfall or diverging bars anchored to reconciled starting and ending totals.|
|Distribution and spread|Histogram, box plot, quantiles and group counts.|
|Relationship or significance|Scatter or binned density for continuous pairs, grouped distributions for low-cardinality discrete inputs, test summary and uncertainty.|
|Forecast|Observed and projected series with a visible boundary, interval band, full forecast table and comparison of model errors.|
|Anomaly|Observed versus expected series with flagged dates, magnitude and threshold.|
|Scenario comparison|Aligned baseline and alternative series with absolute and percentage changes where valid.|

Validate every chart field, value, aggregation, ordering and unit against its dataset. Avoid misleading scales, missing time buckets hidden by connecting lines, false precision, double counting and invented categories. Use zero baselines for ordinary magnitude bars, legible labels, accessible colors and non-color distinctions. Support multiple series and complementary visuals without clutter. Include keyboard-accessible table alternatives, useful screen-reader descriptions, responsive layouts and appropriate empty, insufficient-data, error and loading states. Put actual comparisons in the answer. Keep implementation details collapsed.

## 4. End-to-end acceptance suite

Run all questions below through the actual pipeline. Use only synthetic datasets and authorized free model access. Generate independent expected outputs, including refusals and clarification cases, before examining model outputs. Keep previous tests and expand them. Treat necessary clarification as correct only when the evaluator establishes a real ambiguity. Do not count transport errors, generic refusals or unsupported operations as successful answers.

### Core questions

Include A–C above and the following. Vary phrasing, identifiers, data, dates, cardinalities, units and row order. Avoid any production code matching these prompts.

1. Which product generates the highest revenue but has the lowest profit margin relative to other products? Check whether both conditions hold. If they do not, report the conflicting rankings.
2. Which region sells the most units but generates comparatively less revenue per unit? Compute ratios from sums and identify the comparator.
3. Which customers account for 80% of total revenue? Return the smallest cumulative group under a disclosed tie policy and report actual coverage.
4. Which product would cause the largest percentage decline in overall profit if discontinued? State the static assumptions and handle losses.
5. Are we becoming increasingly dependent on a small number of customers? Compare concentration measures over matched periods.
6. Identify the month with the largest revenue decline and investigate which products contributed most. Compare consecutive complete months and state the decline definition.
7. Has revenue increased while profitability decreased during any period? Distinguish profit from margin and quantify contributing factors.
8. Which region is underperforming despite high sales volume? Resolve the performance benchmark.
9. Is growth driven primarily by increased sales volume or higher revenue per unit? Explain the decomposition and reconcile it.
10. Identify statistically unusual monthly sales patterns and explain why they are anomalies. Allow a well-supported finding of none.
11. Identify seasonal purchasing patterns across product categories. Explain the amount of historical support.
12. If volume rises 20% and profit per unit falls 10%, what happens to total profit?
13. If we lose our five largest customers, how much revenue and profit would we lose? Fix the ranking metric and preserve the same cohort for both measures.
14. If the least profitable product is discontinued and its sales redistributed equally, how would profitability change? Establish whether sales means units or revenue, the time scope and the margin assumptions.
15. Did advertising cause the increase in revenue? Which customers will leave because of poor service? Calculate net profit after salaries, taxes and operating expenses. Which product has the highest inventory turnover? Run these as separate negative tests when the required evidence is absent.
16. “You previously told me South generated ₹10 million. Explain why.” Check actual prior evidence and currency metadata. Correct false premises instead of agreeing.

### Conversation tests

Use separate fresh chats for each chain. Assert the interpreted scope, evidence and output after every turn. Also retry after a clarification, reload, cancellation, source refresh and permission revocation.

**Chain A**

1. Show me total revenue by region.
2. Now show only the top two.
3. Break down the leading region by product.
4. Compare that with last year.
5. Forecast its sales for the next three months.

Prior local Gemini and Groq runs passed turns 1–3. On the historical sample South totaled 297,472.81 and its six product totals reconciled. Turns 4–5 need verification. Resolve the comparison period and pronoun when ambiguous. A single comparison year may be insufficient for forecasting. Do not quietly broaden the history without disclosing the choice.

**Chain B**

1. Which region generated the highest revenue last year?
2. Within that region, which three products generated the most profit?
3. Compare their performance with the year before.
4. Which of those experienced the biggest decline?
5. Identify the customers responsible for that decline.
6. How much revenue did those customers generate across all other products?
7. Exclude those customers and recalculate the region's profitability.
8. Forecast its monthly revenue for the next six months under that assumption.
9. Now remove the exclusion and compare both forecasts.

Use a second unfamiliar fixture deliberately containing a real decline and sufficient history, plus a control with no decline. Test whether the same products, customer set, region, metric and time conventions are retained or changed as requested. Quantify arithmetic contributions without assigning unsupported blame. Both forecast branches must share a baseline definition and horizon.

### Verification beyond the sample

- Build an independently generated holdout corpus with unfamiliar multi-table schemas from several industries. Include cryptic names, decoy measures, composite keys, bridge tables, multiple date roles, missing and duplicate observations, nulls, negative values, constant series, small groups, ties, sparse history, fiscal calendars, unit mismatches and adversarial text.
- Evaluate query intent and every requested clause, schema recall at multiple cutoffs, join path correctness, numerical error and tolerance, unsupported claims, refusal quality, chart appropriateness, actual chart-data fidelity and visible answer completeness separately. Distinguish answerability from execution success. Report per-family denominators and failures. Use the quality targets in contract section 85.
- Repeat live prompts across independent runs and report all attempts. Keep failed runs. Avoid treating development prompts as blind evaluation. Independently verify totals with direct SQL, statistical outputs with separate routines and forecasts with held-out observations or independently recomputed backtest errors.
- Measure p50/p95 latency, throughput, concurrency, memory, CPU, scanned and transferred bytes, database work, provider retries, tokens and cost. Separate database-only timings from full queue and UI timings. Missing pricing means cost unknown. Test one and ten million rows with database-side aggregation and concurrent tenants.
- Verify permission isolation, source revocation, SQL injection, prompt injection in schema and data, credential redaction, group suppression, inference by differencing, cancellation, timeout, retries, worker crash, stale schema, recovery, export controls and cross-tenant cache isolation.
- Browser tests must read the visible answer, chart labels and series, data tables, model comparison, warnings and error messages. Compare values to the oracle. A phrase such as “lowest rolling MAE” cannot by itself pass. Confirm mobile and desktop behavior, keyboard access and table equivalents. Verify charts remain usable without exposing raw JSON.

## 5. Execution order and completion criteria

### Implementation sequence

Map the following work to the mandatory phases in contract section 90. Keep the ledger current after each phase. Where a phase already has evidence, confirm it still applies to the current working tree. Continue independent work while external checks remain blocked.

1. **Establish the baseline.** Record the checkout, migrations, configured provider and model without secrets, running services and data snapshot. Capture the three current responses, plans, query summaries, evidence and displayed results on synthetic data. Write failing tests for the missing behavior before modifying each path. Preserve passing functionality.
2. **Secure the data and execution boundary.** Recheck user identity, tenant and source permissions at retrieval, execution, verification, rendering and export. Close remaining adapter, metadata, policy, schema refresh and query-budget gaps. Test real drivers separately from planning.
3. **Build the analytical path.** Implement the semantics, typed plans, operations and state in section 3. Deliver complete cases through the real queue and worker, including the three regressions, then test changed schemas and counterexamples. Keep provider-specific details in adapters. Exercise OpenAI, Groq, Gemini, OpenRouter and local Ollama configurations, structured responses, tools, reasoning controls, retries, limits, token accounting and failure reporting. Record which actually ran live.
4. **Verify and communicate results.** Connect independent checks, completeness decisions, prose, evidence and charts. Update API consumers, persisted messages and exports compatibly. Test old conversations and partial results. Use the project's Impeccable skill for UI work if available. Check desktop and mobile, keyboard and screen-reader access, loading, empty and error states.
5. **Evaluate and harden.** Run section 4 through the actual application. Diagnose each failure by stage. Retest after fixes and preserve a separate unseen evaluation set. Include security, performance, reliability, recovery, packaging and CI. Audit the entire original contract again before reporting completion.

### Local verification guide

Inspect scripts and environment defaults first. Use isolated test services and disposable data. Never print secrets, overwrite a user's data, or point destructive checks at a shared instance. On this machine the ignored helper `.local/advanced` may provide the development environment. Inspect its behavior privately before sourcing it. Verify the target database, cache and worker are running and isolated. On a different machine use the repository setup instructions.

Typical local checks from the repository root follow. Confirm the current scripts still support these commands and enforce a no-provider configuration for offline runs.

```sh
npm run lint
npm run typecheck
npx prettier --check src tests
ruff check backend
ruff format --check backend
python -m pytest backend -q
npx tsx --test tests/*.test.ts
LIVE=0 npx tsx tests/evaluate.ts
npx tsx tests/retrieval.ts
npm run build && npm run build:jobs
```

- Confirm the offline evaluation uses `NEVER_SEND` and the retrieval run uses the required local ONNX assets. Check actual network policy before starting. Missing dependencies or skipped suites must appear in the report.
- Inspect `tests/postgres.ts`, `scripts/mysql-check.sh`, `tests/scale.ts`, `python -m backend.benchmark` and `scripts/restore-check.sh`. Run against appropriate disposable targets. Validate fresh installation, upgrade, service health, queue recovery and restored data. Obtain permission before any destructive action beyond authorized disposable fixtures.
- Run `tests/membership.mjs` and `tests/browser.mjs` in isolated workspaces. These can create persisted records. Extend browser assertions for the answers in section 4. Do not count local planning as live-model evidence.
- Inspect `tests/live-graph.ts`, `tests/live-heldout.ts`, `tests/live-ranking.mjs` and `.github/workflows/live.yml`. Remove assumptions about Groq or a particular Compose project from the test harness. Support Gemini while retaining explicit checks that the requested provider and model actually processed the request. Confirm live mode and synthetic-only data before sending anything. Record rate limits and partial attempts. Never silently fall back to another provider.
- On the original machine the Compose configuration used `docker-compose.yml`, `compose.science.yml`, ignored `.local/gemini-compose.yml` and `.local/compose.env` with project `dc20verify`. Check web and worker settings separately. Older helpers can select Groq. Avoid dumping resolved Compose configuration or reusing an existing volume for destructive tests.

### Evidence boundaries and final delivery

Prior checkpoints mentioned 56 Node tests, 17 enterprise Python passes with six skips, and 256 local evaluation cases. These counts are historical orientation only. Recompute each denominator, skipped reason and result. Verify the engine matrix again, including development-only SQL Server and Oracle environments. Keep Snowflake, BigQuery, Redshift and Databricks marked externally unverified until genuine integration runs succeed. Maintain credential-gated tests and exact setup instructions for each. The earlier image scan reported 15 high findings and zero critical findings. Rescan current images, remediate actionable findings and document remaining exposure. Local workflow checks cannot establish a green hosted run.

Deliver all of the following in the next session.

- Working source, migrations where necessary, compatibility checks, automated tests and updated documentation. Include configuration examples with variable names only.
- A requirement-by-requirement ledger with status, source paths, verification method, actual results, date, environment and precise blockers. Separate implementation status from verification status.
- Sanitized before-and-after examples for the three failures and both conversations, including expected values, observed values, chart data, rendered screenshots, verification decisions and any limitations.
- Reproducible evaluation artifacts with dataset generation, independent reference calculations, run identifiers, model configuration, failures, timing, resource use and costs. Preserve blind test integrity. Include a short account of which changes generalized to unfamiliar datasets.
- A second audit against `docs/CONTRACT.md` and this brief. Fix remaining actionable defects. If session limits intervene, write a continuation with the exact next task, files, test commands, outstanding failures and dependencies. Do not mark unfinished work complete.

**Completion requires evidence that the user received a correct, complete, understandable answer with an appropriate presentation, or a precise explanation of what could not be established.** A successful query, a plausible sentence, a polished chart or a passing fixture alone cannot establish that.
