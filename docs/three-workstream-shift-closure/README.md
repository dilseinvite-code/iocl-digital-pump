# Three-workstream shift closure

## Outlet workflow
1. Enter and save meter readings, opening and closing tank dips, and applicable CNG/lube data.
2. **Close Daily Readings**. This freezes daily reading sources and releases the operational slot for the next shift, even if receipt work and financial reconciliation are pending.
3. **Fuel Receipt & Decantation** starts in the receipt view. Select the receiving outlet, actual business date and shift (including old pending shifts). Add each tanker invoice with one or more receiving tanks. Enter seal checks, observed density, invoice density, temperature, actual PRE/POST dip evidence, and real decantation timestamps. A late entry must use actual receiving-shift timestamps; do not use the date of data entry to move physical stock between shifts.
4. Complete each delivery or cancel an undelivered invoice. A CSP/Dealer Manager with assigned outlet receipt-write, shift-close and stock-read authority reviews every delivery. **Approve receipts & final stock** atomically saves final reconciliation and locks the receipt workstream; if no fuel arrived, explicitly select **Confirm no delivery & final stock**. No dummy invoice or quantity is created.
5. Financial reconciliation is independently completed using the existing finance rules. Overall closure is PENDING until both finance and receipt approvals are complete. The database operational status CLOSED means daily readings are frozen; the overall closure indicator distinguishes the complete three-workstream closure.
6. Physical events crossing shifts require verified allocation and authorized review; do not put a later shift's physical delivery in an older pending shift solely because paperwork was entered late.

## Integrity
- Migration 0050 adds only the deferred receipt marker and index; no existing shifts, master data, collections, stock or financial records are modified.
- Historical closed/locked shifts are not reopened. Only an explicitly deferred shift permits late receipt creates, status/line edits, and PRE/POST dips. Ordinary closed daily readings remain locked.
- Every mutation is conditionally guarded at the database write. The approval reservation freezes receipt writes while checking terminal receipt states, linked dip evidence and measured volume. Final stock rows, approval marker and audit commit in a single D1 batch. An uncertain outcome is REVIEW REQUIRED, not an automatic retry.
- Previously computed stock is provisional while receipt approval is pending; the daily report is not marked complete. Approved receipt quantities are included exactly once. Finance records are never modified during receipt approval.
- Existing closure endpoint remains available for old workers and databases. The new button is advertised only when the additive table is available.

## Production release gate
Use isolated migration rehearsal and an approved D1 backup/Time Travel recovery point. Apply **only** migrations/additive/0050_deferred_shift_receipts.sql, after verifying migration 0042 is present. Do not apply the frozen historical baseline. Check outlet/shift/stock/finance row counts before and after installation. Deploy compatible Worker and frontend following the established release process; do not open, close, or change live shifts during installation. Obtain explicit approval before installing this live schema. Once deferred receipt records exist, use forward fixes rather than removing the table or deploying code that cannot recognize pending receipt work.
