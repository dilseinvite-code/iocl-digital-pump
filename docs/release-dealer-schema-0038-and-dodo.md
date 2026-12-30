# Schema-only Dealer Master activation and DODO display

The operator requested direct activation of the existing additive 0038 migration,
without provisioning a new hosted staging database or taking a separate export.
This is a scoped release decision for the schema only, not a general waiver of
the import safety gate. Require fresh native D1 Time Travel recovery, pinned
production target, exact approved SQL digest, full regression/build and isolated
local Wrangler rehearsal. Native Time Travel is not a durable independent backup.
Abort on unexpected existing/partial extension objects or target mismatch.

The three new tables hold source metadata. They start empty; the saved Excel
draft remains immutable. No historical operational record, lease, finance record,
or source data is automatically copied or modified. Production bulk import
and all production extension mutation routes remain locked. Any later source data
write requires its own reviewed field-level preview and approval.

The existing A_SITE enum is presented as DODO in outlet labels, search, setup
dropdowns and compliance reports. This intentionally does not change stored
classification codes, operational eligibility, original Excel site labels,
or signed agreement site classes. COCO and CODO are unchanged.
