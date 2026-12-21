# Database adapters

|Provider|Implementation and local evidence|
|---|---|
|PostgreSQL 17|Local observations and legacy single relation, plus SQLAlchemy/psycopg multi-table. TLS, grouped 10,000-row join totaling 45,000 and writable-role rejection passed.|
|SQLite|Read-only URI, trusted schema disabled, progress deadline. SQLite files passed worker lease, access, stale catalog and composite join tests.|
|DuckDB|Read-only file, external access disabled, bounded threads and memory. Composite joins, blocked writes, numerical checks and scale runs passed.|
|MySQL 8.4 and MariaDB 11.8|PyMySQL with verified TLS, restrictive grant validation and read-only transaction. Decimal join and month grouping passed on each.|
|SQL Server and Oracle|Microsoft mssql-python and python-oracledb. Local Developer and Free databases passed grouped joins, dates and reconciliation via development connections. Production certificate and TCPS paths remain unverified.|
|Snowflake, BigQuery, Redshift and Databricks SQL|Driver packages installed, credential policy and typed compilation implemented. Calendar statements compiled offline for all six enterprise dialects. No authorized cloud execution. Keep disabled until verified.|

See [fixture setup and verification](docs/RESUME.md#provider-verification-procedure). Install backend/enterprise.txt in an isolated environment or build with ENTERPRISE_DRIVERS=1. The base container installs only backend/requirements.txt.

Set SOURCE_REGISTRY to a JSON object keyed by operator-chosen reference. Example for a synthetic file, replacing the organization UUID and choosing actual names from the database.

```json
{"lab":{"org":"organization UUID","provider":"sqlite","targetEnv":"DC_SOURCE_LAB","root":"readings","tables":{"readings":["k","flow","stamp"],"sector":["k","basin"]},"exposure":"NEVER_SEND"}}
```

Inject DC_SOURCE_LAB separately into web and worker. Use an absolute read-only file path for sqlite or duckdb (mount the same file in both containers). For postgresql use a SQLAlchemy URL with sslrootcert and a matching hostname, and set schema in the registration. For mysql or mariadb use a URL with ssl_ca pointing at a trusted CA. Grant only SELECT. Set members to an array of permitted member UUIDs to restrict access, including administrator access to results. Omission shares with the organization. Exposure defaults to NEVER_SEND. Changing policy invalidates the catalog binding. Restart both services after rotation. Choose Databases → Registered databases → Test & connect.

The root defines observation grain. Include all components of every necessary key in the allowlist. Discovery stores permitted types, keys, declared relationships and a fingerprint. Before execution the adapter compares live metadata and rejects drift. Group queries use left joins along unambiguous declared paths to unique targets. Ratios and weighted means require root operands. Queries return at most 1,001 groups to detect overflow. SQLAlchemy binds values and SQLGlot checks a dialect-rendered statement. The process deadline stops local work but does not prove remote cancellation. Limit egress externally. Use trusted operator configuration only.

Legacy PostgreSQL registrations use org, host, optional port, database, user, passwordEnv, schema, table, columns, optional caEnv and serverName. These run through src/lib/sources.ts. Manual refresh currently deletes chats and aliases after UI confirmation. Disconnect cascades through history. No scheduled sync.

Optional registration settings apply to relational sources. `rowScope` maps root column names to nonempty lists of permitted values (AND across columns, IN within each list). `minimumGroup` rejects the entire answer if a group has fewer source or contributing rows than specified. It does not stop differencing. `exports:false` denies the export endpoint. `profileRows` enables bounded prefix statistics for up to 48 permitted root columns, with at most 10,000 rows. Profiles are omitted when the disclosure threshold exceeds one. They are discovery samples and never used as exact question answers. Limit source permissions and index filters separately. A prefix limit alone does not bound database work on sparse filters.
