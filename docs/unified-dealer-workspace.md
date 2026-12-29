# Unified Dealer Master and compliance

Operator: Compliance Register, Pending Actions, Documents, Reports & PDF.
Existing agreement, inspection, claim and payment records are authoritative.
Source-only land/lease evidence is accessible in a collapsed outlet-specific reference.
Global admins with outlet and document read permissions see Dealer Master, including
their own immutable 26-column drafts, outlet matching and the existing import review.
The form can prefill from the exact RO's saved draft; save still requires explicit review.
Structured source evidence appears separately in the report, not in payment totals or status.

## Activation gate
0038 is additive optional storage for RO, land and lease evidence, not a signed agreement
or rent ledger. This release does not apply it or enable production import writes.
Use the local Stage 5 rehearsal, Stage 6 isolated hosted read-only gate, and the original
workbook dry run. Verify row count, actual yellow cells, all 26 columns, exact RO code,
missing City/PIN and hierarchy, conflicting existing values, and proposed source-only
links. Retain original workbook and draft. Obtain explicit production approval and
verified backup/restore evidence before migration or controlled write activation.
Follow docs/dealer-master-stage5-release-gate.md and
docs/dealer-master-stage6-hosted-readonly.md. Never overwrite existing legal or operational
data, automatically register pending ROs, or infer signed agreement status from Excel.
