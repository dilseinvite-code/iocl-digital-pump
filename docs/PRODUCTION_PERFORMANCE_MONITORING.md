# IOCL production performance monitoring (Phase 6)

## Continuous synthetic checks
The **IOCL production health and access monitor** workflow runs every six hours and can be started manually in Actions. It checks the deployed frontend shell, Cloudflare /api/health, CORS and unauthenticated access guards for Daily Operations, single-day DSR and multi-day DSR. The run summary records HTTP status, wall time and available Worker timing metrics. Failures turn the run red; no business data or credentials are accessed.

The guarded code-only performance release workflow also runs the API-only probe after deploy, requiring the new D1 invocation count header. No database migration is performed.

## Request instrumentation
- `Server-Timing`: `auth`, `db`, `handler`, `total` durations in ms and `dbq` (D1 invocations, not SQL statements).
- DB duration is cumulative across calls and can exceed wall-clock total when reads overlap; do not sum the durations as if strictly serial.
- Slow requests (>1,000 ms) and 5xx responses log only route groups, HTTP method/status, duration, auth/database duration and D1 invocation count. No raw outlet/shift identifiers, query parameters or records in these timing logs.
- An explicit DSR resource-limit response is handled by Phase 5's smaller batch or legacy fallback.

## Real authenticated validation
The public monitor does not test authenticated DSR calculations against live records or prove a specific speed improvement. An authorized operator can use DevTools Network on the same outlet and date range to compare the number of DSR data calls, wall time, `Server-Timing` and report quantities, including dates with no entry. Do not share cookies, tokens, business data or unredacted HAR files.
Use the existing disposable local D1 integration tests and fixture browser tests for correctness, permissions and failure handling.

If an Actions run fails, inspect the named probe and current deployment state. For Worker production diagnosis, use the account's existing Cloudflare dashboard metrics or available logs. This phase does not purchase a plan, change Cloudflare logging settings, collect live operational data or enable extra paid monitoring services.
