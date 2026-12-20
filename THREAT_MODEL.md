# Threat model

| Boundary | Control | Residual risk / required action |
|---|---|---|
|Browser → API|Session lookup on requests, origin and JSON checks on writes, hashed secrets, user-scoped retrieval|Sandbox registration, shared links, no distributed rate limiting or MFA. Disable sandbox; add verified identity, rotation and secure reset.|
|Organization → storage|Explicit org and owner checks, FK cascades, bound source registration|No PostgreSQL RLS or composite tenant FKs. Add both, prevent concurrent administrator demotion races, test all role transitions.|
|Operator → external DB|Fixed server registry, TLS peer checks, grants, compiler, read-only transactions|Trusted host/operator and relation definitions. Enforce independent DNS/egress controls, restrict extensions, schemas and privileges. No untrusted endpoints.|
|Untrusted text → model|Separate instructions, limited schema, closed plan, deterministic renderer, no generated SQL/code|Incorrect interpretation, sensitive group labels and prompt injection may influence decisions. Disable exposure by default, require field-level policies and live evaluation.|
|User → analytical outputs|Aggregate limit, owned chat checks, decimal reconciliation, exported CSV quoting|No minimum-group disclosure protections or differencing control. Do not use with sensitive populations. Deletion cannot recall downloaded files.|
|Worker → resources|Leases, timeouts, organization admission, cooperative cancellation|No strict CPU/RAM isolation per job, unlimited historical storage, and potential repeated provider calls. Limit network, storage, process concurrency and spend independently.|

Testing in EVALUATION.md is functional assurance, not proof against all threats.
