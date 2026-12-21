# Local measurements

Newer [Groq and database measurements](docs/RESUME.md#measurements-from-this-continuation) supplement the original runs below.

Apple M5, Node 24.18, Python 3.11, PostgreSQL 17 in Docker and local DuckDB 2.0.1. Single runs on synthetic data. No latency guarantees.

|Workload|Qualifying facts|Concurrent operations|Observed milliseconds|Throughput per second|
|---|---:|---:|---|---:|
|PostgreSQL aggregate|1,000,000|1|315|—|
|PostgreSQL aggregate|10,000,000|1|746|—|
|DuckDB two joins|1,000,000|1|93|10.77|
|DuckDB two joins|1,000,000|4|139, 125, 136, 135|28.81|
|DuckDB two joins|10,000,000|1|138|7.24|
|DuckDB two joins|10,000,000|4|230, 190, 257, 250|15.57|

`npx tsx tests/scale.ts` scans a ten-million-row temporary table and returns 20 groups. Sums were 499,500,000 and 4,995,000,000. `python -m backend.benchmark` creates a fact table, 1,000 relays and 20 areas. Requests re-read metadata, compile, join, aggregate, reconcile and check every group against a closed-form expectation. All 10 requests matched. Process peak RSS reported by macOS reached 777,388,032 bytes including data generation. Concurrency is within one Python process. No HTTP, model, queue or process launch overhead is included. Do not compare engine speeds across these different workloads.

The generated local evaluation passed 256/256 cases in 441 ms in one run. Cancellation was observed after 253 ms including a 250 ms timer. Both are narrow local checks.

On 4,320 synthetic orders, 36 monthly observations, six forecast steps and 12 rolling origins, linear trend MAE was 2,636.13 versus naive 2,985.54. RMSE was 2,945.59, WAPE 7.41% and MASE 2.47. Earlier observed errors gave 30/39 interval hits (76.9%), below the nominal 90%. Selection and scoring used the same series. Calibration and independent validation remain open. A straight-line fixture gave zero trend MAE. Neither fixture establishes general forecast accuracy.
