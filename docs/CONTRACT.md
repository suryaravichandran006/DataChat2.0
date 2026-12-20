# DataChat 2.0 — Complete Enterprise AI Data Intelligence Platform

## 1. Mission and implementation mandate

Act as a principal software architect, senior AI engineer, database engineer, data scientist, security engineer, DevOps engineer and quality assurance engineer.

Build DataChat 2.0 from scratch as a complete, production-oriented, universal AI data intelligence platform.

You do not have access to the previous DataChat repository. Do not assume any existing implementation, infrastructure, components or files. Everything required must be created within this project.

DataChat is not a conventional text-to-SQL chatbot. It is an intelligent, autonomous, evidence-driven AI data analyst capable of understanding an organization's databases, interpreting natural-language business questions, conducting complex analytical investigations, performing statistical analysis, generating reliable forecasts and delivering accurate, understandable answers.

**Backend intelligence, accuracy, scalability, security and reliability are the absolute priorities.**

Build a minimal functional frontend for testing and operating the complete backend. A separate engineering agent will redesign the frontend later.

Do not stop after generating an architecture, implementation plan, prototype or demonstration. Implement the system, execute available tests, investigate failures, fix defects and deliver a working repository.

Do not leave placeholder implementations, simulated intelligence, fake integrations, TODO-based functionality, hardcoded analytical responses or unfinished core features.

Where external credentials or infrastructure prevent genuine verification, explicitly document the blocker. Never claim that an untested integration works.

---

# PART I — PRODUCT VISION

## 2. Core product experience

The intended experience is:

1. An organization administrator connects a database.
2. DataChat automatically discovers and understands the database.
3. Authorized organization members ask questions in natural language.
4. DataChat understands the actual analytical objective.
5. DataChat identifies the appropriate data sources, tables, columns, relationships and metrics.
6. DataChat dynamically plans and executes the required analysis.
7. DataChat verifies the findings.
8. DataChat presents an accurate, useful and evidence-backed answer.
9. Users continue asking contextual follow-up questions naturally.

The user should never need to understand SQL, database schemas, statistical methods or internal analytical workflows.

The system must adapt to unfamiliar databases and unfamiliar questions without requiring developers to implement new question-specific handlers.

## 3. Problems this rebuild must eliminate

The previous generation of DataChat suffered from:

- Poor understanding of natural-language questions.
- Incorrect table selection.
- Incorrect column selection.
- Incorrect interpretation of business metrics.
- Limited analytical capabilities.
- Restrictive question classification.
- Excessive reliance on predefined analytical workflows.
- Weak understanding of database relationships.
- Poor handling of complex follow-up questions.
- Inadequate forecasting capabilities.
- Unreliable analysis of large databases.
- Confident but incorrect answers.
- Unnecessary clarification questions.
- Excessive interface complexity.

Design the new architecture specifically to prevent these failures.

## 4. Non-negotiable principles

- Intelligence over feature count.
- Accuracy over speed when the two conflict.
- Database-side computation over transferring raw records.
- Dynamic analytical planning over hardcoded question handlers.
- Deterministic computation over LLM-generated arithmetic.
- Verified evidence over confident speculation.
- Explicit uncertainty over fabricated answers.
- Secure execution over unrestricted autonomy.
- Minimal frontend complexity.
- Modular, maintainable backend architecture.
- Database independence.
- Measurable performance and correctness.

No organization-specific table names, column names, metric names, currencies, fiscal periods or analytical assumptions may be hardcoded into the intelligence engine.

---

# PART II — SYSTEM ARCHITECTURE

## 5. Technology stack

Use the following recommended architecture unless a demonstrably better alternative is justified.

### Backend

- Python 3.12 or a compatible supported version.
- FastAPI.
- Pydantic.
- SQLAlchemy where appropriate.
- Alembic for migrations.
- Async-compatible networking and database clients.
- OpenAPI documentation.

### Application infrastructure

- PostgreSQL for application metadata.
- pgvector for semantic retrieval.
- Redis for caching, coordination and task infrastructure.
- Durable background workers with persistent execution state.
- S3-compatible object storage for large artifacts and exports.

### AI infrastructure

- Official OpenAI SDK.
- Configurable model provider abstraction.
- Structured model outputs and tool calling.
- Separate model configuration for planning, schema interpretation, verification, embeddings and answer synthesis.
- Explicit token budgets and cost controls.

Do not hardcode an unverified OpenAI model identifier. Models must be configurable through environment variables or authorized administrative settings.

### Analytical infrastructure

- SQLGlot for SQL parsing and dialect-aware processing.
- Polars for efficient analytical computation.
- DuckDB for isolated analytical workloads.
- NumPy and SciPy.
- scikit-learn.
- StatsForecast and other justified statistical forecasting libraries.
- PyArrow for efficient columnar data interchange.

### Frontend

- Next.js.
- React.
- TypeScript.
- Tailwind CSS.
- Accessible, lightweight UI components.
- A suitable charting library.

### Infrastructure

- Docker.
- Docker Compose.
- GitHub Actions.
- OpenTelemetry.
- Prometheus-compatible metrics.
- Structured application logging.

Use compatible, supported dependency versions. Generate lockfiles and verify dependency compatibility.

## 6. Architectural boundaries

Implement a modular backend with clearly separated responsibilities:

- Authentication and identity.
- Organizations and membership.
- Authorization and policy enforcement.
- Database connectivity.
- Schema discovery.
- Data profiling.
- Semantic knowledge.
- Entity resolution.
- Conversation management.
- Intent understanding.
- Analytical planning.
- SQL generation.
- SQL validation.
- Query execution.
- Statistical analysis.
- Forecasting.
- Machine learning.
- Analytical verification.
- Answer synthesis.
- Artifact generation.
- Background jobs.
- Observability.
- Audit and compliance.
- Evaluation and benchmarking.

Prefer a modular monolith with independently scalable workers initially. Do not introduce unnecessary microservice complexity.

Maintain strict interfaces between modules.

The API layer must not contain the core intelligence logic.

The frontend must not contain analytical business logic.

Avoid monolithic files, excessive coupling, duplicated implementations and undocumented abstractions.

## 7. Suggested repository structure

```text
datachat/
  apps/
    web/
  backend/
    app/
      api/
      core/
      auth/
      organizations/
      permissions/
      connections/
      catalog/
      profiling/
      semantic/
      retrieval/
      entities/
      conversations/
      intelligence/
        intent/
        planning/
        tools/
        orchestration/
        verification/
        synthesis/
      query/
        generation/
        validation/
        execution/
        optimization/
      analytics/
        statistics/
        forecasting/
        machine_learning/
        diagnostics/
      artifacts/
      workers/
      security/
      observability/
      models/
      repositories/
    migrations/
    tests/
  packages/
    api-client/
  infrastructure/
  benchmarks/
  evaluations/
  scripts/
  docs/
  .github/workflows/
  docker-compose.yml
  .env.example
  README.md
```

Adapt this structure where necessary, but preserve clear architectural boundaries.

---

# PART III — UNIVERSAL DATABASE CONNECTIVITY

## 8. Database adapter architecture

Create a unified database adapter contract.

Implement adapters for:

- Microsoft SQL Server.
- PostgreSQL.
- MySQL.
- MariaDB.
- Oracle.
- Snowflake.
- Google BigQuery.
- Amazon Redshift.
- Databricks SQL.
- SQLite.
- DuckDB.

The architecture must allow future adapters without rewriting the intelligence engine.

Each adapter must expose appropriate capabilities for:

- Connection testing.
- Authentication.
- TLS configuration.
- Connection pooling or equivalent session management.
- Schema discovery.
- Table and view discovery.
- Column metadata.
- Primary and foreign keys.
- Index discovery where supported.
- Query execution.
- Streaming results.
- Query cancellation.
- Execution timeouts.
- Query cost estimation where supported.
- Dialect-specific SQL generation.
- Read-only enforcement.
- Error normalization.
- Health checks.
- Data profiling.
- Metadata synchronization.

Implement capability detection rather than assuming all databases behave identically.

Handle database-specific differences in:

- Date and time functions.
- Identifier quoting.
- Pagination.
- Window functions.
- Common table expressions.
- JSON fields.
- Numeric precision.
- Time zones.
- Null behavior.
- Case sensitivity.
- Nested and repeated fields.
- Query parameters.
- Catalog and schema conventions.

Do not simply generate PostgreSQL SQL and attempt to execute it against every provider.

## 9. Connection security

Implement:

- Encrypted credential storage.
- Secure secret references.
- TLS certificate verification.
- Credential rotation support.
- Read-only credential validation.
- Configurable connection limits.
- Connection isolation by organization.
- Secure connection deletion.
- Connection timeout handling.
- Protection against server-side request forgery.
- Controlled private-network connectivity.
- Explicit network access policies.
- Protection against cloud metadata endpoint access.
- Safe error messages that never expose passwords or connection strings.

Support legitimate private enterprise database connections through explicitly authorized network configuration.

Never expose credentials to the LLM, frontend, logs or unauthorized users.

---

# PART IV — AUTOMATIC DATABASE UNDERSTANDING

## 10. Database knowledge engine

This is one of the most important components of DataChat.

When a database is connected, initiate a durable discovery workflow that constructs a persistent knowledge representation of the database.

The system must understand more than table and column names.

Discover and maintain:

- Database catalogs.
- Schemas.
- Tables.
- Views.
- Columns.
- Data types.
- Nullability.
- Primary keys.
- Foreign keys.
- Unique constraints.
- Indexes.
- Comments and descriptions.
- Estimated row counts.
- Table sizes.
- Partitioning metadata.
- Relationships.
- Data freshness.
- Temporal coverage.
- Data quality characteristics.

Support databases with hundreds or thousands of tables.

Do not send an entire large database schema to the LLM for every question.

## 11. Intelligent data profiling

Implement scalable profiling that discovers:

- Minimum and maximum values.
- Null percentages.
- Approximate distinct counts.
- Cardinality.
- Numeric distributions.
- Date ranges.
- Common categorical values.
- Potential identifiers.
- Potential measures.
- Potential dimensions.
- Currency fields.
- Units of measurement.
- Boolean indicators.
- Duplicate patterns.
- Potential personally identifiable information.
- Data quality anomalies.

Use database-native metadata and efficient aggregate queries.

Use sampling where appropriate for discovery, but clearly distinguish sampled profiles from exact analytical results.

Never perform uncontrolled full-table scans during onboarding.

Implement configurable profiling budgets, concurrency limits and incremental refresh.

## 12. Semantic understanding

Construct a semantic knowledge layer that identifies likely business concepts.

Examples:

- Customers.
- Products.
- Orders.
- Transactions.
- Revenue.
- Costs.
- Profit.
- Inventory.
- Employees.
- Locations.
- Suppliers.
- Payments.
- Events.

These examples must not become mandatory domain assumptions.

The system must also work with healthcare, logistics, manufacturing, finance, education, SaaS, IoT and other unfamiliar schemas.

For each inferred semantic concept, store:

- Candidate meaning.
- Supporting evidence.
- Confidence.
- Source tables and columns.
- Applicable relationships.
- Potential ambiguities.
- Units.
- Temporal interpretation.
- Validation status.
- Administrator-confirmed definitions.

Support automatic inference from:

- Table names.
- Column names.
- Comments.
- Data types.
- Statistical profiles.
- Relationships.
- Representative permitted values.
- Organization-specific terminology.
- Previously validated analytical definitions.

Treat inferred semantics as hypotheses until adequately supported.

Never silently assume that a field called `amount` represents revenue.

## 13. Relationship intelligence

Construct a relationship graph covering:

- Declared foreign keys.
- Candidate inferred foreign keys.
- Composite keys.
- One-to-one relationships.
- One-to-many relationships.
- Many-to-many relationships.
- Bridge tables.
- Fact and dimension relationships.
- Join cardinality.
- Potential orphan records.
- Relationship confidence.

Infer undeclared relationships using metadata, naming, uniqueness and controlled overlap checks.

Prevent incorrect joins that inflate totals.

Detect fan-out, duplicated aggregation and incompatible data grains.

Maintain verified and inferred relationships separately.

## 14. Metric intelligence

Support reusable business metric definitions.

Each metric should be capable of representing:

- Name and aliases.
- Formula.
- Source tables.
- Source columns.
- Aggregation method.
- Data grain.
- Filters.
- Currency or units.
- Date semantics.
- Applicable dimensions.
- Null handling.
- Business rules.
- Ownership.
- Version.
- Validation status.

Support both automatically discovered metrics and administrator-confirmed metrics.

Handle non-additive and semi-additive metrics correctly.

Do not assume averages, percentages, inventory balances or distinct counts can be aggregated like ordinary sums.

## 15. Schema evolution

Implement:

- Scheduled metadata refresh.
- Manual refresh.
- Incremental synchronization.
- Schema versioning.
- Change detection.
- Added and removed table detection.
- Changed column type detection.
- Relationship changes.
- Metric invalidation.
- Stale embedding invalidation.
- Cache invalidation.
- Safe recovery from interrupted synchronization.

The intelligence engine must not continue relying on outdated schemas after structural changes.

---

# PART V — INTELLIGENT RETRIEVAL AND CONTEXT

## 16. Hybrid schema retrieval

Implement a hybrid retrieval engine combining:

- Lexical search.
- Semantic embeddings.
- Metadata filtering.
- Business terminology matching.
- Entity matching.
- Relationship graph traversal.
- Metric retrieval.
- Data type compatibility.
- Temporal compatibility.
- Candidate reranking.

Retrieve relevant tables and columns based on the analytical objective rather than superficial keyword similarity.

For ambiguous questions, retrieve competing candidates and compare supporting evidence.

Expand relevant join paths when required.

Support iterative retrieval if the initial context is insufficient.

Avoid excluding relevant tables simply because their names differ from the user's wording.

## 17. Entity resolution

Implement dynamic resolution of user-mentioned entities against permitted database values.

Handle:

- Product names.
- Customer names.
- Employee names.
- Locations.
- Identifiers.
- Abbreviations.
- Aliases.
- Typographical errors.
- Partial matches.
- Organization-specific terminology.

Use efficient, controlled database lookups.

Distinguish exact matches from fuzzy matches.

When multiple materially different entities match, request clarification only if the ambiguity cannot be safely resolved.

Do not silently choose an arbitrary entity.

## 18. Context construction

Build a structured context package for each analytical task containing:

- User objective.
- Conversation context.
- Relevant schema.
- Candidate metrics.
- Candidate entities.
- Relevant relationships.
- Data availability.
- Applicable security policies.
- Business definitions.
- Temporal context.
- Previous verified findings.

Enforce token budgets.

Compress irrelevant context without losing critical semantics.

Never include unauthorized schema metadata or prohibited data values.

---

# PART VI — THE AI INTELLIGENCE ENGINE

## 19. General-purpose analytical orchestration

Build a tool-driven analytical engine capable of dynamically decomposing questions into executable analytical tasks.

Do not implement a rigid router that supports only a fixed list of question categories.

The system must support previously unseen combinations of analytical operations.

Implement a durable orchestration workflow with:

1. Question interpretation.
2. Context resolution.
3. Relevant knowledge retrieval.
4. Ambiguity assessment.
5. Analytical planning.
6. Plan validation.
7. Tool execution.
8. Intermediate result inspection.
9. Adaptive replanning.
10. Verification.
11. Answer synthesis.

The engine must be able to inspect intermediate results and decide whether further analysis is required.

Use bounded iterations, execution budgets and explicit termination conditions.

Prevent infinite agent loops.

## 20. Intent understanding

The system must identify:

- The user's actual objective.
- Requested metrics.
- Relevant entities.
- Comparison periods.
- Time granularity.
- Filtering conditions.
- Ranking requirements.
- Desired analytical depth.
- Implied business terminology.
- Whether the user requests historical analysis, prediction or recommendations.
- Whether the question refers to a previous answer.
- Whether multiple analytical tasks are required.

Support conversational phrasing, imperfect grammar and incomplete questions.

Examples:

- “How are we doing this year?”
- “Which item performed best yesterday?”
- “Why did that happen?”
- “Compare it with last month.”
- “What about Chennai?”
- “What will happen if demand drops?”
- “Which customers should we focus on?”
- “Find anything unusual.”
- “Do you think next quarter will be better?”

Interpret these using the available database knowledge and conversation context.

Do not invent missing business definitions.

## 21. Clarification policy

Ask clarification questions only when the missing information materially changes the answer and cannot be reliably inferred.

When possible:

- Resolve ambiguity through database discovery.
- Use previously confirmed business definitions.
- Use conversational context.
- Provide a reasonable answer under a clearly stated assumption.
- Present multiple interpretations if useful.

Never force users to choose technical table or column names.

Avoid asking unnecessary questions simply because the analytical engine is uncertain about its own retrieval.

## 22. Dynamic analytical plans

Create a typed analytical plan representation.

A plan should support:

- Objectives.
- Dependencies.
- Data sources.
- Metrics.
- Dimensions.
- Filters.
- Time ranges.
- Required tools.
- Intermediate artifacts.
- Validation criteria.
- Resource budgets.
- Failure recovery.
- Completion criteria.

Represent complex tasks as dependency-aware execution graphs where appropriate.

Allow parallel execution of independent analytical steps.

Allow replanning when:

- A query fails.
- A table is unavailable.
- Results contradict assumptions.
- Data is insufficient.
- An unexpected relationship is discovered.
- A different analytical technique is required.

Validate all model-generated plans before execution.

## 23. Analytical tool registry

Create a typed, extensible registry of analytical tools.

Implement tools for:

- Schema exploration.
- Metadata retrieval.
- Entity lookup.
- Metric resolution.
- Relationship inspection.
- SQL generation.
- SQL execution.
- Query cost estimation.
- Result inspection.
- Aggregation.
- Statistical analysis.
- Time-series analysis.
- Forecasting.
- Anomaly detection.
- Correlation.
- Regression.
- Segmentation.
- Cohort analysis.
- Contribution analysis.
- Scenario analysis.
- Data quality assessment.
- Visualization generation.
- Evidence verification.

Each tool must define:

- Input schema.
- Output schema.
- Required permissions.
- Execution constraints.
- Resource limits.
- Error behavior.
- Audit behavior.

Do not expose unrestricted database or operating-system execution to the model.

## 24. Model integration

Use structured outputs for critical operations.

Implement:

- Typed model response validation.
- Retry policies.
- Exponential backoff.
- Rate-limit handling.
- Provider timeout handling.
- Token usage tracking.
- Cost tracking.
- Prompt versioning.
- Model configuration.
- Controlled fallback behavior.
- Context budgeting.
- Tool call validation.
- Cancellation propagation.

Use model capabilities appropriate to each task.

Do not require the most expensive model for every operation.

However, do not sacrifice complex analytical correctness merely to reduce token consumption.

Never silently substitute a different model when that substitution violates organization configuration or privacy requirements.

---

# PART VII — SQL GENERATION AND EXECUTION

## 25. SQL generation engine

Generate dialect-correct SQL from validated analytical objectives.

Support:

- Complex joins.
- Aggregations.
- Subqueries.
- Common table expressions.
- Window functions.
- Ranking.
- Time-series aggregation.
- Conditional aggregation.
- Distinct counts.
- Percentiles where supported.
- Period-over-period comparisons.
- Cohort queries.
- Funnel analysis.
- Nested structures where supported.
- Multiple dependent queries.

SQL must be grounded in verified schema metadata.

Never hallucinate tables, columns or functions.

## 26. SQL validation

Before executing any query:

- Parse SQL using a dialect-aware parser.
- Validate referenced tables.
- Validate referenced columns.
- Validate allowed operations.
- Validate authorization.
- Validate join paths.
- Validate data grain.
- Validate function usage.
- Validate parameter bindings.
- Validate resource limits.
- Validate read-only behavior.

Block:

- INSERT.
- UPDATE.
- DELETE.
- DROP.
- ALTER.
- TRUNCATE.
- MERGE.
- Unauthorized stored procedure execution.
- File access.
- External network access.
- Privilege escalation.
- Unsafe functions.
- Multiple-statement injection.
- Unauthorized cross-database access.
- Dialect-specific write operations disguised as reads.

Do not rely solely on checking whether SQL starts with SELECT.

Account for writable CTEs, SELECT INTO, unsafe functions, external table access and other dialect-specific escape paths.

Use read-only database credentials as an independent enforcement layer.

Fail closed when SQL safety cannot be established.

## 27. Query execution

Implement:

- Parameterized execution.
- Connection pooling.
- Statement timeouts.
- Cancellation.
- Streaming.
- Backpressure.
- Query concurrency controls.
- Per-organization quotas.
- Query cost controls.
- Result size controls.
- Query deduplication.
- Safe retries.
- Normalized errors.
- Execution metrics.
- Result provenance.

Use transactions or consistent snapshots where supported and necessary.

Avoid silently combining results from inconsistent snapshots.

Do not automatically retry expensive queries indefinitely.

## 28. Query optimization

Implement safe optimization strategies including:

- Projection pruning.
- Predicate pushdown.
- Database-side aggregation.
- Partition pruning.
- Indexed filtering.
- Efficient join selection.
- Query plan inspection where supported.
- Approximate operations only when explicitly appropriate.
- Cache reuse.
- Reuse of intermediate results.

Do not modify customer database indexes or schemas automatically.

Provide optional, clearly separated optimization recommendations.

## 29. Query repair

When SQL fails:

1. Classify the error.
2. Determine whether repair is permitted.
3. Retrieve additional schema context if necessary.
4. Generate a corrected query.
5. Revalidate the entire query.
6. Execute within the remaining budget.

Never repair around security restrictions.

Distinguish syntax errors, schema errors, permissions, timeouts, connectivity issues and resource exhaustion.

Bound the number of retries.

---

# PART VIII — LARGE-SCALE DATA PROCESSING

## 30. Million-record and enterprise-scale support

DataChat must be designed to analyze databases containing millions or hundreds of millions of records.

The LLM must never receive millions of raw records.

Use:

- Database-native computation.
- Predicate pushdown.
- Aggregate queries.
- Columnar processing.
- Streaming cursors.
- Chunked computation.
- Memory limits.
- Spill-to-disk where appropriate.
- Intermediate artifact storage.
- Controlled parallelism.
- Cache reuse.
- Partition-aware execution.

Separate analytical result completeness from frontend display limits.

For example, a table may display only 100 rows while the analytical computation covers every relevant record.

Never calculate a total from a truncated preview and present it as the complete total.

## 31. Exact versus approximate analysis

Maintain explicit metadata identifying whether results are:

- Exact.
- Sampled.
- Estimated.
- Approximate.
- Predicted.
- Partial.

Never silently substitute approximate results for exact business metrics.

When approximation is necessary, explain its methodology and limitations.

## 32. Performance objectives

Establish measurable targets rather than unsupported performance claims.

Benchmark:

- One million records.
- Ten million records.
- Larger datasets where infrastructure permits.
- Wide tables.
- Multi-table joins.
- Complex aggregations.
- Concurrent users.
- Long-running analytical tasks.
- Large schema catalogs.

Track:

- Query latency.
- End-to-end latency.
- Database execution time.
- Model execution time.
- Memory consumption.
- Token usage.
- Cache hit rate.
- Throughput.
- Failure rate.
- Cancellation latency.

Target interactive performance for straightforward indexed analytical questions, with asynchronous progress for expensive investigations.

Report actual measured results, hardware and dataset characteristics.

---

# PART IX — ADVANCED ANALYTICS

## 33. General analytical capabilities

Implement reusable analytical primitives that can be composed dynamically.

Support:

- Descriptive statistics.
- Comparative analysis.
- Trend analysis.
- Period-over-period analysis.
- Growth rates.
- Rankings.
- Distribution analysis.
- Percentiles.
- Contribution analysis.
- Variance decomposition.
- Segmentation.
- Cohort analysis.
- Retention analysis.
- Funnel analysis.
- Pareto analysis.
- Correlation.
- Regression.
- Anomaly detection.
- Change-point detection.
- Scenario analysis.
- Sensitivity analysis.
- Predictive modeling.
- Forecasting.

These capabilities must not become a restrictive list of supported question templates.

## 34. Statistical correctness

Implement correct handling of:

- Missing values.
- Outliers.
- Sample sizes.
- Weighted averages.
- Numeric precision.
- Confidence intervals.
- Statistical significance.
- Multiple comparisons where applicable.
- Distribution assumptions.
- Confounding variables.
- Correlation versus causation.
- Data leakage.
- Class imbalance.
- Incomplete time periods.

The LLM must not invent statistical calculations.

All quantitative claims must come from executed analytical tools.

## 35. Diagnostic intelligence

For questions such as “Why did revenue decline?”, the engine should dynamically investigate:

- Whether the decline is real.
- Relevant comparison periods.
- Changes in volume.
- Changes in price.
- Product contribution.
- Geographic contribution.
- Customer contribution.
- Category contribution.
- Unusual events visible in the data.
- Changes in data completeness.
- Other relevant dimensions discovered from the schema.

Select appropriate techniques based on the available data.

Do not hardcode revenue-specific logic as the only diagnostic capability.

Distinguish observed contributing factors from proven causal relationships.

## 36. Exploratory intelligence

Support open-ended questions such as:

- “Find interesting patterns.”
- “What should I be concerned about?”
- “Which areas are underperforming?”
- “What opportunities are visible in our data?”

Develop a bounded exploration strategy that identifies meaningful metrics, investigates significant changes and ranks findings by relevance, magnitude and evidence quality.

Avoid generating trivial insights or statistically unsupported discoveries.

---

# PART X — FORECASTING AND PREDICTIVE INTELLIGENCE

## 37. Forecasting engine

Build a genuine forecasting subsystem.

When a user requests future performance, automatically determine:

- Target metric.
- Relevant historical data.
- Time granularity.
- Forecast horizon.
- Data sufficiency.
- Missing periods.
- Seasonality.
- Trend.
- Outliers.
- Structural breaks.
- Potential explanatory variables.
- Applicable forecasting models.

Support appropriate methods including:

- Naive baselines.
- Seasonal naive baselines.
- Moving-average methods.
- Exponential smoothing.
- ETS.
- ARIMA or AutoARIMA.
- Theta methods.
- Intermittent-demand forecasting.
- Regression-based forecasting.
- Other justified models.

Select models based on empirical validation, not model complexity.

## 38. Forecast evaluation

Implement:

- Time-aware train/test splits.
- Rolling-origin backtesting.
- Multiple forecast horizons.
- Baseline comparisons.
- MAE.
- RMSE.
- WAPE.
- MASE.
- Appropriate handling of zero-valued series.
- Prediction interval evaluation.
- Leakage prevention.

Prefer simpler models when they perform equally well or better.

Do not present a forecast as reliable merely because a sophisticated algorithm was used.

## 39. Forecast outputs

Return structured forecast artifacts containing:

- Historical observations.
- Forecast values.
- Forecast dates.
- Prediction intervals.
- Selected model.
- Evaluation metrics.
- Data coverage.
- Assumptions.
- Known limitations.
- Relevant explanatory factors.

Clearly distinguish historical facts from future estimates.

If the data is insufficient, explain why and identify what additional data would improve the forecast.

## 40. Scenario and what-if analysis

Support questions such as:

- “What happens if sales increase by 15%?”
- “What if our costs rise next quarter?”
- “How would demand change under these assumptions?”

Use explicit assumptions and deterministic scenario calculations.

Use predictive models only when suitable historical evidence exists.

Do not present hypothetical scenarios as actual predictions.

## 41. Machine learning

Support bounded, task-appropriate predictive modeling when the database contains sufficient suitable data.

Implement:

- Feature preparation.
- Target validation.
- Train/test separation.
- Time-aware splitting where required.
- Leakage prevention.
- Baseline models.
- Model evaluation.
- Explainable outputs.
- Reproducible random seeds.
- Artifact versioning.

Do not automatically train expensive models for ordinary analytical questions.

---

# PART XI — ANSWER VERIFICATION

## 42. Independent verification engine

Every significant analytical answer must pass a verification process.

Verification must not simply ask the same LLM whether its own answer looks correct.

Implement deterministic checks wherever possible.

Validate:

- Metric definitions.
- Table selection.
- Column selection.
- Entity resolution.
- Time ranges.
- Filter conditions.
- Join correctness.
- Data grain.
- Aggregation correctness.
- Units.
- Currency.
- Arithmetic.
- Ranking.
- Result completeness.
- Statistical methodology.
- Forecast validity.
- Authorization.

For complex or high-impact findings, use independent cross-check queries or alternative computations when feasible.

## 43. Numerical grounding

Create a structured evidence registry.

Each significant numerical claim should reference:

- Executed query or analytical operation.
- Result identifier.
- Relevant source data.
- Calculation method.
- Units.
- Time range.
- Verification status.

The final answer must not contain unsupported numerical claims.

Implement post-generation checks that compare answer claims against verified evidence.

If verification fails, repair the analysis or return a transparent limitation.

## 44. Confidence and uncertainty

Do not generate arbitrary confidence percentages.

Represent uncertainty using evidence quality, semantic ambiguity, data completeness, statistical uncertainty and verification outcomes.

Distinguish:

- Verified findings.
- Findings based on explicit assumptions.
- Estimates.
- Forecasts.
- Inconclusive findings.
- Unavailable information.

When an answer cannot be established reliably, say so.

Never fabricate a successful answer to hide a failed analytical workflow.

---

# PART XII — CONVERSATIONAL INTELLIGENCE

## 45. Conversation management

Implement persistent conversations and messages.

Support:

- New conversations.
- Conversation history.
- Renaming.
- Deletion.
- Contextual follow-ups.
- Regeneration.
- Conversation continuation.
- Structured analytical artifacts.
- Persistent execution references.

Maintain conversation isolation by organization and user permissions.

## 46. Contextual follow-ups

The engine must understand references such as:

- “Why?”
- “Compare that with last year.”
- “Show only the top five.”
- “What about another region?”
- “Forecast the same metric.”
- “Break it down by product.”
- “Use a chart instead.”

Store structured analytical state rather than relying exclusively on raw chat transcripts.

Maintain:

- Previous metrics.
- Previous filters.
- Previous time ranges.
- Previous entities.
- Previous data sources.
- Previous findings.
- Previous analytical assumptions.
- Previous result references.

Allow users to change one dimension of a previous question without losing the remaining context.

Revalidate permissions before reusing previous artifacts.

## 47. Conversation summarization

Implement token-efficient conversation summarization.

Preserve important analytical facts, user corrections, assumptions and validated definitions.

Do not allow summaries to replace or corrupt authoritative analytical evidence.

---

# PART XIII — ANSWER GENERATION AND ARTIFACTS

## 48. Response synthesis

Generate answers that directly address the user's question.

Adapt the response length to the analytical complexity.

A simple question should receive a simple answer.

A complex investigation should receive a structured explanation.

Where appropriate, include:

- Direct answer.
- Key findings.
- Supporting evidence.
- Relevant tables.
- Charts.
- Forecasts.
- Assumptions.
- Limitations.
- Recommended follow-up questions.

Avoid generic business commentary and repetitive explanations.

Do not add recommendations that are unsupported by the data.

## 49. Structured response contract

Return typed API responses containing:

- Conversation ID.
- Message ID.
- Execution ID.
- Execution status.
- Answer text.
- Structured findings.
- Evidence references.
- Tables.
- Chart specifications.
- Forecast artifacts.
- Assumptions.
- Warnings.
- Verification results.
- Source freshness.
- Execution metadata.
- Export availability.

Design versioned response schemas so the future frontend can render advanced analytical experiences without backend changes.

## 50. Visualization intelligence

Generate structured visualization specifications rather than relying on static images.

Support:

- Line charts.
- Bar charts.
- Area charts.
- Scatter plots.
- Histograms.
- Box plots.
- Heatmaps.
- Stacked charts.
- Forecast charts.
- Waterfall charts.
- Appropriate tabular alternatives.

Choose visualizations based on data characteristics and analytical objectives.

Validate chart values against actual results.

Prevent misleading axes, incorrect aggregation and inappropriate chart types.

## 51. Exports

Support secure exports of authorized analytical results in:

- CSV.
- XLSX.
- JSON.

Include metadata and provenance where appropriate.

Use background jobs for large exports.

Apply export permissions, resource limits, expiration and access checks.

Never expose unrestricted customer database dumps through the export system.

---

# PART XIV — ASYNCHRONOUS EXECUTION

## 52. Durable analytical jobs

Do not implement complex analysis as a single long-running synchronous HTTP request.

Create a durable execution system supporting:

- Queued.
- Running.
- Waiting.
- Completed.
- Failed.
- Cancelled.
- Expired.

Persist execution state.

Support:

- Worker recovery.
- Heartbeats.
- Leases.
- Idempotency.
- Retry policies.
- Job cancellation.
- Execution deadlines.
- Resource budgets.
- Orphaned job recovery.
- Partial artifact cleanup.

Avoid duplicate execution following worker crashes.

## 53. Live progress

Implement server-sent events or another suitable streaming mechanism.

Emit meaningful progress based on actual execution events.

Examples:

- Understanding question.
- Retrieving database knowledge.
- Resolving relevant entities.
- Planning analysis.
- Executing query.
- Analyzing results.
- Running forecast.
- Verifying findings.
- Preparing answer.

Do not simulate progress with arbitrary timers.

Support reconnection and execution status recovery.

## 54. Cancellation

Cancellation must propagate through:

- Model requests where supported.
- Queued jobs.
- Running workers.
- Database queries.
- Statistical computations.
- Export generation.

Prevent abandoned work from consuming resources indefinitely.

---

# PART XV — ORGANIZATIONS AND AUTHENTICATION

## 55. Multi-tenant architecture

DataChat is a multi-tenant enterprise application.

Support multiple independent organizations.

Every organization must have isolated:

- Members.
- Database connections.
- Credentials.
- Knowledge catalogs.
- Conversations.
- Analytical results.
- Jobs.
- Caches.
- Exports.
- Usage records.
- Audit records.

Enforce tenant isolation at multiple layers.

Use PostgreSQL row-level security where appropriate, alongside explicit application authorization.

Never rely exclusively on frontend filtering.

## 56. Roles

Implement three primary roles.

### Platform administrator

Can manage:

- Organizations.
- Organization administrators.
- Platform health.
- Platform configuration.
- System usage.

Must not automatically receive unrestricted access to customer database contents.

### Organization administrator

Can manage:

- Organization members.
- Invitations.
- Member removal.
- Roles.
- Database connections.
- Business definitions.
- Data access policies.
- Essential organization settings.

Can also use analytical chat.

### Organization member

Can:

- Ask questions.
- Access authorized databases.
- View their permitted conversations.
- View and export authorized analytical results.
- Manage their own account settings.

Use granular permissions internally while keeping the visible role system simple.

## 57. Authentication

Implement:

- Invite-only registration.
- Secure sign-in.
- Secure password hashing using Argon2id or equivalent.
- Password reset.
- Email verification.
- TOTP-based MFA.
- Recovery codes.
- Session management.
- Session revocation.
- Secure logout.
- Rate limiting.
- Account lockout protections.
- CSRF protection where applicable.

Use secure, HttpOnly cookies for browser sessions where appropriate.

Avoid storing long-lived authentication secrets in browser local storage.

## 58. Member management

Implement:

- Invite member.
- Accept invitation.
- Resend invitation.
- Revoke invitation.
- List members.
- Search members.
- Change role.
- Remove member.
- Disable account access.
- Revoke active sessions.

Prevent accidental removal of the last organization administrator.

Implement reliable transactional email delivery with retries and an outbox or equivalent mechanism.

Provide a local email testing service for development.

---

# PART XVI — SECURITY AND PRIVACY

## 59. Defense in depth

Implement security across every architectural layer.

Include:

- Authentication.
- Authorization.
- Tenant isolation.
- Secure database credentials.
- Read-only query execution.
- Input validation.
- Output validation.
- Rate limiting.
- Resource quotas.
- Secure headers.
- CSRF protection.
- CORS configuration.
- Injection prevention.
- XSS prevention.
- SSRF prevention.
- Dependency scanning.
- Secret scanning.
- Audit logging.

Threat-model the complete system.

## 60. Data access policies

Support granular policies covering:

- Database access.
- Schema access.
- Table access.
- Column access.
- Row-level access.
- Sensitive data handling.
- Export permissions.
- Model exposure permissions.

Implement model exposure policies equivalent to:

- ALLOWED.
- MASKED.
- NEVER_SEND.

Enforce these policies before information reaches any LLM, embedding provider, cache, log or external analytical service.

Apply policies to discovery, profiling, retrieval, query execution, answer synthesis and exports.

Do not allow unauthorized inference through joins, derived values or aggregation.

Implement appropriate protections against small-group disclosure and repeated differencing attacks where required by policy.

## 61. Prompt injection defense

Treat all external data as untrusted.

This includes:

- Database comments.
- Table descriptions.
- Column descriptions.
- Text records.
- User questions.
- Retrieved documents.
- Model-generated tool arguments.

Database content must never override system instructions or security policies.

Implement:

- Instruction/data separation.
- Typed tool interfaces.
- Policy checks outside the model.
- Restricted tool permissions.
- Safe context construction.
- Output validation.
- Adversarial testing.

The LLM must never be the sole security boundary.

## 62. Analytical sandbox

Any advanced analytical execution must occur in a restricted environment.

If dynamic code execution is supported, require:

- Process or container isolation.
- No unrestricted network access.
- Restricted filesystem access.
- No customer database credentials.
- No application secrets.
- CPU limits.
- Memory limits.
- Execution time limits.
- Restricted dependencies.
- Controlled input and output artifacts.

Prefer registered analytical primitives over arbitrary generated code.

Do not expose unrestricted Python execution, shell execution or host filesystem access to users or models.

## 63. Audit logging

Record security-relevant and analytical events, including:

- Authentication.
- Failed sign-in.
- Member changes.
- Permission changes.
- Connection changes.
- Schema discovery.
- Query execution.
- Analytical execution.
- Export generation.
- Policy violations.
- Administrative actions.

Protect audit records from unauthorized modification.

Redact secrets and sensitive values.

Implement configurable retention and secure deletion policies.

## 64. Data lifecycle

Support:

- Conversation deletion.
- Artifact expiration.
- Cache expiration.
- Organization deletion.
- Database disconnection.
- Credential deletion.
- Configurable retention.
- Background cleanup.
- Documented backup retention behavior.

Never leave orphaned credentials or accessible artifacts after authorization is revoked.

---

# PART XVII — APPLICATION DATA MODEL

## 65. Persistent application entities

Design normalized, indexed application models for:

- Users.
- Organizations.
- Memberships.
- Invitations.
- Sessions.
- MFA credentials.
- Recovery codes.
- Database connections.
- Encrypted secret references.
- Schema catalogs.
- Tables.
- Columns.
- Relationships.
- Data profiles.
- Semantic concepts.
- Metric definitions.
- Entity aliases.
- Embeddings.
- Access policies.
- Conversations.
- Messages.
- Analytical executions.
- Execution steps.
- Query records.
- Evidence records.
- Analytical artifacts.
- Forecast artifacts.
- Export jobs.
- Usage records.
- Audit events.
- Email outbox records.

Use appropriate foreign keys, constraints, unique indexes and tenant-scoped indexes.

Use migrations rather than automatic uncontrolled schema creation.

Support clean installation and safe schema upgrades.

---

# PART XVIII — API DESIGN

## 66. API requirements

Create a consistent, versioned REST API.

Cover:

- Authentication.
- Account management.
- Organizations.
- Members.
- Invitations.
- Database connections.
- Connection testing.
- Discovery jobs.
- Schema metadata.
- Business definitions.
- Access policies.
- Conversations.
- Messages.
- Analytical execution.
- Execution progress.
- Cancellation.
- Artifacts.
- Exports.
- Usage.
- Health.
- Readiness.
- Platform administration.

Implement:

- Typed request and response schemas.
- Consistent error formats.
- Pagination.
- Filtering.
- Request IDs.
- Idempotency where required.
- Authorization.
- Rate limits.
- OpenAPI documentation.

Generate or provide a typed TypeScript API client for the future frontend.

Document streaming events and analytical artifact contracts.

---

# PART XIX — MINIMAL FUNCTIONAL FRONTEND

## 67. Frontend scope

Do not spend significant engineering effort on visual polish.

The frontend is a functional interface for operating and validating the complete backend.

A separate engineering agent will redesign it later.

Use a simple, clean, responsive interface with basic accessibility.

Do not build elaborate dashboards, decorative cards, animations, marketing pages or unnecessary navigation.

## 68. Regular user interface

Implement:

- Sign-in.
- Invitation acceptance.
- Password reset.
- MFA.
- New conversation.
- Conversation history.
- Chat input.
- Database selection.
- Streaming analytical progress.
- Cancellation.
- Answer rendering.
- Basic data tables.
- Basic charts.
- Forecast rendering.
- Expandable evidence and methodology.
- Export actions.
- Account settings.

All functionality must use genuine backend APIs.

Do not use mocked analytical responses.

## 69. Organization administrator interface

Implement minimal pages for:

### Members

- List members.
- Invite members.
- Change roles.
- Remove members.
- Manage pending invitations.

### Databases

- Add database.
- Select provider.
- Enter connection configuration.
- Test connection.
- Start discovery.
- View discovery status.
- Refresh metadata.
- Disconnect database.

### Settings

- Organization settings.
- Access policies.
- Business definitions.
- Essential security configuration.

Hide administrator pages from unauthorized members.

## 70. Platform administrator interface

Implement basic functionality for:

- Organization creation.
- Organization management.
- Administrator assignment.
- Platform health.
- Usage information.

Keep this interface minimal.

## 71. Frontend handover requirements

Document:

- All routes.
- API contracts.
- Authentication flow.
- Permission model.
- Streaming protocol.
- Chart specification format.
- Forecast artifact format.
- Evidence format.
- Error states.
- Loading states.
- Component boundaries.

The future frontend redesign must not require changes to the core intelligence engine.

---

# PART XX — OBSERVABILITY AND RELIABILITY

## 72. Observability

Implement OpenTelemetry-compatible instrumentation.

Capture:

- HTTP request traces.
- Analytical execution traces.
- Model call traces.
- Database query traces.
- Worker traces.
- Cache operations.
- Forecast execution.
- Verification operations.

Use correlation IDs across distributed execution.

Implement structured logs with appropriate redaction.

## 73. Operational metrics

Expose metrics for:

- Request latency.
- Query latency.
- Analytical latency.
- Model token usage.
- Model cost.
- Queue depth.
- Worker utilization.
- Connection pool utilization.
- Cache hit rate.
- Query failures.
- Verification failures.
- Forecast failures.
- Cancellation.
- Security policy violations.
- Resource consumption.

Avoid unbounded metric cardinality.

## 74. Reliability

Implement:

- Liveness checks.
- Readiness checks.
- Graceful shutdown.
- Worker recovery.
- Connection recovery.
- Retry policies.
- Circuit breakers where appropriate.
- Backpressure.
- Resource limits.
- Failure isolation.
- Dependency health monitoring.

A failed external database must not crash the entire platform.

A failed organization workload must not exhaust resources for every other organization.

## 75. Backup and recovery

Document and implement appropriate tooling for:

- Application database backups.
- Backup restoration.
- Metadata recovery.
- Artifact recovery where required.
- Encryption key management.
- Disaster recovery.
- Migration rollback strategies.

Test restoration rather than assuming backups are sufficient.

---

# PART XXI — TESTING AND EVALUATION

## 76. Testing strategy

Testing is a mandatory implementation requirement, not an optional final activity.

Create:

- Unit tests.
- Integration tests.
- Database adapter contract tests.
- API tests.
- Security tests.
- Authorization tests.
- Tenant isolation tests.
- Worker tests.
- Recovery tests.
- Statistical correctness tests.
- Forecasting tests.
- Frontend end-to-end tests.
- Performance benchmarks.
- AI evaluation suites.

Use deterministic fixtures and reproducible seeds.

Mock external dependencies only where appropriate for unit tests.

Do not use mocked model responses as the sole evidence of analytical intelligence.

## 77. Database integration testing

Use real database instances where practical.

Include local integration environments for:

- PostgreSQL.
- Microsoft SQL Server.
- MySQL.
- MariaDB.
- SQLite.
- DuckDB.

Provide credential-gated integration tests for cloud and proprietary providers.

Test:

- Connection establishment.
- Schema discovery.
- Profiling.
- Query execution.
- Dialect correctness.
- Cancellation.
- Timeout handling.
- Error normalization.
- Read-only enforcement.
- Connection isolation.

Clearly distinguish implemented adapters from genuinely verified adapters.

## 78. Analytical benchmark datasets

Create multiple independent benchmark datasets representing different domains.

Include:

- Retail.
- E-commerce.
- Finance.
- Manufacturing.
- Logistics.
- SaaS.
- Healthcare-style synthetic data.
- Unfamiliar synthetic business schemas.

Include realistic complications:

- Cryptic table names.
- Cryptic column names.
- Missing foreign keys.
- Duplicate records.
- Null values.
- Multiple currencies.
- Multiple date fields.
- Conflicting metric candidates.
- Complex join paths.
- Many-to-many relationships.
- Large fact tables.
- Schema changes.
- Incomplete time periods.

Use synthetic or appropriately licensed public datasets.

Do not use real sensitive customer data.

## 79. AI evaluation suite

Build an extensible evaluation harness with hundreds of diverse questions, including held-out questions and unfamiliar schemas.

Include questions requiring:

- Simple aggregation.
- Complex aggregation.
- Correct table selection.
- Correct column selection.
- Multi-table joins.
- Entity resolution.
- Business metric interpretation.
- Temporal reasoning.
- Ranking.
- Comparative analysis.
- Diagnostic analysis.
- Forecasting.
- Statistical analysis.
- Contextual follow-ups.
- Ambiguity handling.
- Data insufficiency detection.
- Security policy enforcement.
- Appropriate refusal of unsupported claims.

Do not overfit prompts to a small fixed benchmark.

Keep held-out evaluation cases separate from development examples.

Include adversarial questions and paraphrased variants.

## 80. Ground-truth evaluation

Evaluate analytical answers against independently computed ground truth.

Do not rely exclusively on SQL string similarity.

Measure:

- Execution correctness.
- Numerical correctness.
- Table selection accuracy.
- Column selection accuracy.
- Join correctness.
- Entity resolution accuracy.
- Temporal interpretation accuracy.
- Metric interpretation accuracy.
- Answer completeness.
- Unsupported claim rate.
- Clarification quality.
- Forecast accuracy.
- Security compliance.
- Latency.
- Token cost.

Use deterministic verification wherever possible.

Human or model-assisted evaluation may supplement, but not replace, numerical ground truth.

## 81. Representative acceptance questions

The system must handle questions such as:

- What were total sales last year?
- Which product sold the most on each day?
- Which customer contributed the highest revenue?
- Which region had the highest growth?
- Compare this quarter with the previous quarter.
- Why did performance decline last month?
- Which products contributed most to that decline?
- What is the forecast for the next six months?
- What happens if demand increases by 15%?
- Which customers are at risk of leaving?
- Are there any unusual transactions?
- What patterns exist in our historical data?
- Which products are frequently purchased together?
- How has customer retention changed?
- Which operational factors correlate with delays?
- What is our most profitable segment?
- Compare that with last year.
- Show only the top five.
- Break it down by region.
- Forecast the same metric.

These are examples, not a fixed supported-question list.

## 82. Adversarial analytical tests

Explicitly test:

- Ambiguous metric definitions.
- Wrong join paths.
- Join fan-out.
- Incorrect aggregation grain.
- Incorrect date fields.
- Incomplete current periods.
- Missing data.
- Misleading correlation.
- Insufficient forecast history.
- Unexpected data distributions.
- Conflicting intermediate results.
- Truncated query results.
- Stale schema metadata.
- Hallucinated table names.
- Hallucinated column names.
- Unsupported numerical claims.

The system must correct the problem or communicate uncertainty.

## 83. Security testing

Test:

- Cross-tenant access.
- Broken object-level authorization.
- Unauthorized database access.
- Unauthorized column access.
- Row-level policy bypass.
- SQL injection.
- Unsafe SQL execution.
- Prompt injection.
- Credential leakage.
- Session hijacking protections.
- CSRF.
- XSS.
- SSRF.
- Export authorization.
- Cache isolation.
- Artifact isolation.
- Permission revocation.
- Malicious database content.
- Resource exhaustion.

Security-critical tests must pass without weakening assertions.

## 84. Performance and resilience testing

Test:

- Million-record workloads.
- Ten-million-record workloads where feasible.
- Concurrent analytical users.
- Large database catalogs.
- Large exports.
- Long-running forecasts.
- Worker crashes.
- Database disconnections.
- Redis interruptions.
- Model provider failures.
- Rate limiting.
- Job cancellation.
- Memory pressure.
- Backup restoration.

Report measured results and unresolved bottlenecks.

## 85. Acceptance quality targets

Use these as engineering targets, not invented achieved results:

- At least 95% numerical correctness on representative straightforward analytical questions.
- At least 90% correctness on a diverse complex analytical benchmark.
- High table and column retrieval recall on unfamiliar schemas.
- Zero unauthorized data exposure in the security test suite.
- Zero unsupported numerical claims in deterministic grounding tests.
- Zero critical known security vulnerabilities in the released build.
- Forecast models evaluated against appropriate baselines.
- Reliable cancellation and crash recovery.
- Successful tenant isolation under concurrent workloads.

If a target is not met, investigate and improve the system.

Report actual results even when they fall below the target.

Never alter evaluation criteria merely to manufacture a passing score.

---

# PART XXII — DEPLOYMENT AND DEVOPS

## 86. Local development

Provide a complete local development environment.

Docker Compose should include the necessary services:

- Frontend.
- Backend API.
- Analytical workers.
- PostgreSQL.
- Redis.
- Object storage.
- Development email service.
- Optional observability infrastructure.
- Optional benchmark databases.

Provide:

- Environment variable template.
- Setup instructions.
- Database migrations.
- Development seed data.
- Initial administrator creation.
- Sample database connections.
- Health checks.

A developer should be able to start the system using documented commands without manually reconstructing missing infrastructure.

## 87. Production deployment

Provide production-oriented Docker images.

Implement:

- Multi-stage builds.
- Non-root containers.
- Minimal runtime dependencies.
- Secure configuration.
- Health checks.
- Graceful shutdown.
- Resource limits.
- Persistent volumes.
- Secret injection.
- TLS termination guidance.
- Worker scaling guidance.
- Database migration procedures.

Do not embed secrets in Docker images or source control.

## 88. Continuous integration

Create GitHub Actions workflows covering:

- Formatting.
- Linting.
- Type checking.
- Unit tests.
- Integration tests.
- Migration validation.
- Frontend build.
- Backend build.
- End-to-end tests.
- Dependency scanning.
- Secret scanning.
- Container scanning.
- Docker build.
- AI evaluation smoke tests.

Provide separate workflows for expensive benchmark suites and credential-gated live evaluations.

Do not disable failing checks to obtain a green pipeline.

## 89. Supply chain security

Implement:

- Dependency lockfiles.
- Automated vulnerability scanning.
- Software bill of materials generation.
- Container vulnerability scanning.
- Secret scanning.
- Documented dependency update procedures.

Resolve critical vulnerabilities and address high-severity vulnerabilities or explicitly document justified exceptions.

---

# PART XXIII — IMPLEMENTATION EXECUTION

## 90. Required implementation order

Work through the following phases without stopping after planning.

### Phase 1 — Foundation

Implement repository structure, configuration, application database, migrations, authentication, organizations, authorization, Docker and CI.

### Phase 2 — Database connectivity

Implement adapter contracts, database adapters, secure credentials, connection management and real integration tests.

### Phase 3 — Database intelligence

Implement discovery, profiling, relationship graphs, semantic knowledge, metric definitions, entity resolution and hybrid retrieval.

### Phase 4 — Core AI intelligence

Implement intent understanding, context construction, dynamic planning, tool registry, orchestration, model integration and conversation state.

### Phase 5 — Governed query execution

Implement SQL generation, validation, authorization, optimization, execution, cancellation and repair.

### Phase 6 — Advanced analytics

Implement statistical analysis, diagnostics, forecasting, machine learning, scenario analysis and visualization artifacts.

### Phase 7 — Verification

Implement evidence tracking, independent checks, numerical grounding, answer validation and uncertainty handling.

### Phase 8 — Durable execution

Implement background jobs, streaming progress, recovery, cancellation, caching, quotas and artifact storage.

### Phase 9 — Minimal frontend

Implement functional chat, authentication, member management, database management and settings.

### Phase 10 — Security hardening

Complete threat modeling, adversarial testing, tenant isolation, privacy controls and dependency remediation.

### Phase 11 — Evaluation and optimization

Run real database tests, AI evaluations, performance benchmarks and resilience tests. Investigate and fix failures.

### Phase 12 — Final delivery

Complete documentation, deployment configuration, frontend handover and implementation verification.

## 91. Execution discipline

Maintain a persistent implementation checklist within the repository.

Track:

- Completed work.
- In-progress work.
- Failed tests.
- Unverified integrations.
- External blockers.
- Architectural decisions.
- Remaining risks.

Continue implementing until all feasible requirements are completed.

If execution limits prevent completing the project in one session, preserve the exact state and provide a precise continuation plan. Do not misrepresent an incomplete project as complete.

Do not spend the majority of the available execution budget on planning, documentation or frontend styling.

Prioritize the working intelligence engine.

## 92. Definition of done

A component is complete only when:

- Its implementation exists.
- It is connected to the application.
- Its security requirements are enforced.
- Its failure modes are handled.
- Relevant tests exist.
- Available tests have been executed.
- Its interfaces are documented.
- No critical placeholder functionality remains.

A feature is not complete merely because an API endpoint, UI button or class exists.

---

# PART XXIV — FINAL DELIVERABLES

## 93. Required repository deliverables

Deliver:

- Complete backend source code.
- Functional minimal frontend.
- Database adapters.
- Database knowledge engine.
- AI orchestration engine.
- Governed SQL execution.
- Statistical analysis engine.
- Forecasting engine.
- Verification engine.
- Authentication and authorization.
- Multi-tenant isolation.
- Durable workers.
- Database migrations.
- Docker configuration.
- CI workflows.
- Automated tests.
- Benchmark datasets and generators.
- AI evaluation harness.
- Deployment documentation.
- Security documentation.
- API documentation.
- Frontend handover documentation.

## 94. Required documentation

Create:

- README.md
- ARCHITECTURE.md
- INTELLIGENCE_ENGINE.md
- DATABASE_ADAPTERS.md
- SECURITY.md
- THREAT_MODEL.md
- API.md
- DEPLOYMENT.md
- OPERATIONS.md
- EVALUATION.md
- BENCHMARKS.md
- FRONTEND_HANDOVER.md
- IMPLEMENTATION_STATUS.md

Documentation must accurately reflect the implemented system.

## 95. Final engineering report

At completion, provide:

1. Architecture summary.
2. Implemented capabilities.
3. Repository structure.
4. Database adapter verification matrix.
5. AI evaluation results.
6. Numerical accuracy results.
7. Forecast evaluation results.
8. Performance benchmarks.
9. Security test results.
10. CI and build results.
11. Deployment instructions.
12. Frontend handover instructions.
13. Known limitations.
14. Unverified integrations.
15. External blockers.
16. Remaining work, if any.

Distinguish clearly between implemented, tested, verified and blocked functionality.

Do not claim production readiness without supporting evidence.

---

# FINAL DIRECTIVE

Build DataChat as a serious enterprise AI data intelligence product.

The central engineering challenge is not generating SQL. It is understanding unfamiliar databases, understanding what users actually want, choosing the correct analytical approach, executing it safely at scale and verifying that the answer is genuinely correct.

The system must be capable of answering previously unseen questions through composable analytical intelligence rather than predefined question handlers.

It must intelligently work with millions of records without sending those records to an LLM.

It must perform genuine statistical analysis and forecasting rather than generating plausible-sounding predictions.

It must protect organization data at every layer.

Keep the frontend bare-bones but functional.

Do not prioritize appearance over backend completeness.

Do not create a superficial demonstration.

Do not fabricate functionality, test results or performance measurements.

Start implementation immediately. Build, test, evaluate, debug and refine the complete system.

**The objective is to create a universal, intelligent, trustworthy AI data analyst — not another database chatbot.**