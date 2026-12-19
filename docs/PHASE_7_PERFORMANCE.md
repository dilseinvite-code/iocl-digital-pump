# Phase 7: final performance refinement

## Implementation
- The DSR report uses a compatibility probe followed by at most three simultaneous requests. Date order, exact outlet/date validation, permission handling, bounded resource-limit fallback and all-or-nothing report export are preserved.
- Within a range request, the Worker selects only the authorized outlet's requested dates, loads core reads and shift evidence once, and filters the read set by the exact shift IDs for each date. No shared cross-request cache or stale report snapshots.
- Chart-backed calibration point counts use one scoped read rather than loading every point per tank. Legacy/unlinked calibration still uses the original repository behavior; this does not introduce a new migration or write path. The existing shift-opening/closing and calibration workflows are not altered.
- The daily summary includes an optional scoped shift template name so current reports avoid further metadata retrieval; old Worker responses keep the exact scoped fallback.
- The independent receipt register reads original documents, independent records and tank options concurrently after the same permission, outlet and date checks; limits and filters are retained.
- No production schema, stored calculations, receipt processing/approval, closure rules or data reset is needed for this release.

## Acceptance criteria
Run full regression, the responsive fixture smoke, code-only Worker release, Vercel production and the read-only health/access probes. Compare daily and monthly summaries to existing saved production records with an authorized operator. Observe the same outlet and dates before/after and mark targets (daily around 2s, monthly around 5s) as met only if measured. Timing depends on outlet density and network; the safe resource fallback may be slower. Record actual browser-observed times separately from database invocation counts.
