# Digital forecourt — implementation and pilot

## Scope

Pump Infrastructure → Digital Forecourt offers a responsive schematic of existing tanks, dispenser cards, physical nozzle slots (odd on left, even on right), tank links, selected shift coverage and saved operational readings. It uses the existing outlet, HR roster, nozzle assignment, shift and meter/stock masters. No layout is hard-coded for COCO 33. Grid order and column count are presentation-only; never use this schematic as a surveyed or safety-engineering diagram.

The existing relationship allows a staff member to operate several nozzles; the existing active-assignment constraint still prohibits different people occupying the same nozzle/date/shift. Unique worker and assigned-nozzle counts are separate. Existing Workforce Operations remains available.

## Pilot steps (staging / local only first)

1. Back up and validate baseline database; rehearse additive migration `migrations/additive/0046_digital_forecourt.sql` in an isolated staging database. It only creates three metadata tables. No original tables or historical readings are rewritten. Existing view can be read without the migration, but saving presentation/contact metadata and the builder are disabled/rejected until applied.
2. Pick COCO 33 in Pump Infrastructure from the user's authorized outlets. Confirm mapped grades, tank capacities, status and calibration using existing forms. Compare tank numbers and exact nozzle mapping against the verified site drawing (do not infer uncertain tank numbering).
3. Open Visual Layout. Confirm every existing DU and nozzle, select a nozzle to highlight its linked tank. Use Arrange layout for display sequence and 1–4 columns; save and reload. On mobile, tap the nozzle to open its inspector.
4. For new infrastructure, open Visual Setup Builder after closing all open/closing shifts. Create the mapped grades/tanks in existing forms first. Add a new DU with 2/4/6 slots or fill only missing slots on an existing active DU. Select a tank for every intended slot; the API resolves the product from the tank. Clone an existing layout if wanted (serial number is not copied). Review and confirm one DU's changes. Repeat as needed; if already configured do not create duplicates.
5. Select a business date and shift. Use the existing workforce roster to schedule staff first, then assign a roster member to a free active nozzle from its inspector. Assign the same member to a second nozzle and verify both highlight, while the unique-staff count remains one. Try a conflicting assignment and verify rejection. Check overnight shift selection uses IST.
6. Click an assigned nozzle from an authorized manager's account. Verify employee code, name, designation, shift, attendance, other assigned nozzles, photo if the account has document-read access, and contact fields. Emergency name/phone are managed in existing HR; optional mobile and relationship can be saved in the inspector by authorized HR editor. Missing values remain missing, not guessed.
7. Open a test shift, enter readings through existing forms, then verify the inspector shows stored opening/closing/testing/net litres and shift snapshot fuel/tank. Verify a saved stock reading is timestamped. Missing data must display as unavailable, not zero. Mark a nozzle unavailable using the existing shift workflow and check the visual status.
8. Verify a restricted role cannot see another outlet or retrieve staff contact data without necessary permissions. Verify layout changes cannot modify tank links and builder rejects active-shift writes. Verify closed shift reports, tanker receipts, density workflow, finance reconciliation and WhatsApp preview remain unchanged.

## Authorization and data protection

- Layout: outlet scope plus tank, DU and nozzle read; saving display arrangement additionally requires DU write.
- Duty: HR attendance read; writes use existing roster and HR nozzle assignment API with existing authorization/locking.
- Assigned staff profile: infrastructure read, outlet scope, attendance read and either HR read or explicit nozzle assignment write. Contact data is fetched on selection only; responses are private/no-store. Photo additionally needs document read. No Aadhaar, bank, salary or document contents are included in profile responses.
- Optional contact editing: HR staff write. Audit records mark the edit without copying private contact numbers.
- Operations: shift read and separate meter/stock read grants. Shows recorded data only; not real-time nozzle activity, audited staff-level sales or live ATG.
- Builder: nozzle write; adding a new DU also requires DU write. Outlet must be active/non-archived. Server validates tank/product scope, slot capacity, source of fuel and active-shift fence inside the atomic batch. Original master IDs, mappings and shift snapshots are not modified. Retry keys prevent duplicate creation. Do not retry with a different configuration until saved state has been verified.

## Release gate

Use draft PR review, CI, staging D1 migration rehearsal, role-based UAT and pilot signoff before any deployment to production. Apply the metadata migration through the existing reviewed additive-migration deployment procedure, not by rebuilding live tables. Roll back the application release if needed; leave additive metadata tables intact rather than dropping stored data. No production migration, outlet setup or actual staff details are included in this implementation.

The module is an operational schematic, not a live dispenser controller or an engineering pipe-routing tool. Equipment maintenance tickets and device telemetry are not integrated; the display shows current master status and recorded shift unavailability only. Historical duty/readings are viewed against the current master layout, with shift snapshots labelled separately.

## Phase 2 — canvas, bulk duties and setup review

- Grid remains the default and its saved arrangement is unchanged. Choose **Canvas view** to see the automatic schematic. All logical tank-to-nozzle links are derived from the existing IDs and matching fuel grades; they are not a surveyed pipeline plan. Select a tank or nozzle, choose all/selected/hidden connections, zoom, pan or fit. The same inspector shows restricted staff details.
- Authorized dispenser editors can **Edit canvas**, drag tank or DU move handles (keyboard arrows also work), auto arrange, and explicitly save. Overlapping nodes, foreign equipment, stale versions and changed equipment lists are rejected. An additive metadata table stores positions only. Newly configured equipment is automatically placed without rewriting previous saved positions.
- **Select multiple nozzles** in either view, choose an existing active roster member, select up to 20 free mapped nozzles, verify the date/shift and confirm. The batch is transactional, uses the existing unique assignment fence, writes one audit record per nozzle and an idempotency journal, and never replaces occupied duties. An employee may operate several nozzles. Historical unopened or closed/closing shifts cannot receive bulk duties; valid future schedules and current open shifts follow the existing roster policy. If outcome is uncertain, refresh the roster and verify before retrying the same request.
- **Visual Setup Builder** starts with read-only inventory review, missing-position and invalid-topology warnings, then an explicit new-DU or missing-slot setup action. Existing tank/calibration forms and the verified per-DU atomic builder remain the source of hardware configuration. Canvas arrangement is independent from hardware setup.
- Migration 0047 adds only two metadata tables. No existing records are modified at release; no employee assignment is created until an authorized user explicitly confirms it. Production deployment uses the existing identity/recovery guard and verifies the existing uniqueness index.
