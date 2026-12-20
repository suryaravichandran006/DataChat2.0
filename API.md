# API v1

Browser POST `/api/v1/{action}` with JSON object and matching Origin. Same-origin session cookie. Response `{data:...}` or `{error:string}` with 400 or 403, `X-Request-Id`, no-store. Unknown/unauthorized objects may return empty lists. GET `/api/health` runs SELECT 1. No generated OpenAPI spec. Types: `src/lib/types.ts`. `src/app/client.ts` wraps HTTP errors.

| Action | Request | Success data |
|---|---|---|
|state, sandbox, logout|empty|Workspace or null; sandbox creates temporary org if enabled|
|login, accept|email,password; accept additionally code,name|Workspace|
|profile, organization|name|Workspace|
|invite|email|code (single use)|
|revoke, role, remove|email for revoke; id for member; role also requires role `admin` or `member`|Workspace|
|import, connect|name and csv text or registered ref|Workspace|
|alias|id of source, field, aliases comma-separated|Workspace|
|refresh, disconnect|source id|Workspace; destructive to chats|
|ask|source UUID, question 1–1500 characters, view Auto/Chart/Table, optional chat UUID and optional requestKey UUID for per-member retry deduplication|id (execution), chat|
|thread|chat id|Job[] in ascending order|
|cancel|execution id|true; reload thread to confirm status|
|rename, delete|chat id and name for rename|Workspace|
|export|execution id|Result with analytical provenance|

GET `/api/v1/progress?chat=UUID` returns text/event-stream `data` JSON `{id,status}` for the latest execution. Status only, not answer tokens. Query thread on changes; reconnect after stream closure until terminal. Terminal: Completed, Clarification, Cancelled, Expired, Failed. In-flight status labels are human-readable, not an enum for business decisions. Events are sampled; rapid transitions may be skipped. State lists latest 200 chats by creation. Reuse an ask key only with identical inputs. Mismatched source, view, question or supplied chat is rejected. No pagination, general idempotency or external token authentication.
