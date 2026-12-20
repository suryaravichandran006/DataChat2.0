# Adapter matrix and setup

| Source | Implementation | Verification |
|---|---|---|
|Local PostgreSQL observations|CSV import, synthetic fixture, profiling on CSV, scoped aggregate and control query|Real PostgreSQL 15, integration and browser tests|
|Registered PostgreSQL|Verified TLS, read-only checks, allowlisted column metadata on one table/view, refresh, aggregate execution|Local TLS role with column grants: 10,000 rows, two allowed fields, sum 45,000; writable role rejected. No customer or cloud testing.|
|Microsoft SQL Server, MySQL, MariaDB, Oracle, Snowflake, BigQuery, Redshift, Databricks SQL, SQLite, DuckDB|Not implemented|Not tested|

The operator, not the browser, controls endpoints. SOURCE_REGISTRY is a JSON object keyed by display reference. Each value contains `org` (UUID from provisioning or Databases), `host`, optional `port`, `database`, `user`, `passwordEnv` (name of injected password variable), `schema`, `table`, `columns` (exact permitted names), optional `caEnv` (name of injected PEM variable) and `serverName` (certificate DNS name). Restart both processes after changes. Choose Databases → PostgreSQL → Test & connect. Use only trusted simple identifiers. Do not point at application tables. Restrict PostgreSQL grants and network egress independently; use a read-only view for row restrictions. No browser connection strings. Rotate the actual referenced secret and restart. Registry binding changes hide existing data; disconnect before changing/removing an entry to delete persisted results. Refresh removes related chats and aliases. No scheduled schema diffing. Metadata discovery does not infer keys, relationships or freshness.

Remote pool lifetime is one operation, with a second connection available for cancellation. A fresh remote pool is not shared across tenants. The PostgreSQL-specific functions in `sources.ts` are not a universal adapter contract. Next adapter work must separate relation/identifier compilation, dialect capabilities, metadata and cancellation, and prove read-only behavior on independent fixtures.
