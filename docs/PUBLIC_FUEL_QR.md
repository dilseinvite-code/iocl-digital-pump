# Customer Fuel Availability QR

## Outlet manager
1. Open **Pump Infrastructure > Digital Forecourt > Customer Fuel QR** for an active outlet. Access requires outlet update and tank-stock read permissions within the outlet scope.
2. Review the customer preview, which uses real recorded quantities only. Publication starts private; no existing outlet is published by the migration.
3. Confirm the public disclosure of aggregate recorded stock and outlet location, then select **Publish outlet & generate QR**. The stable outlet-specific link opens without authentication. Download the QR PNG or printable poster.
4. Customers may scan the QR, or open `/fuel` to search all participating outlets by pump name, outlet code, city/district or postcode and compare grade totals. Directions use the stored outlet location.
5. Unpublish to immediately remove the listing and disable the QR. Republishing preserves the same link. Actions are audited and version-fenced.

## Recorded stock, not a live inventory or sales guarantee
Each publicly shown grade combines the latest recorded net volume of every eligible active tank belonging to that outlet and grade. Active product and outlet-product mapping are required. Liquid grades are displayed with simple names (MS = Petrol; HSD = Diesel; XP95, XP100, XTRAGREEN Diesel and other mapped liquid grades). No tank/nozzle identifiers, internal capacity values, staffing, sales, finances, raw readings or authentication details are returned. A recent recording of zero is distinct from unknown. A total is hidden if any included active tank is missing a reading, has a mismatched grade, invalid volume, future timestamp or a reading older than 12 hours. Valid totals are rounded down to whole litres, and the displayed timestamp is the oldest reading used. Do not calculate implied real-time stock from unverified sales. Existing shift/tanker workflows are unchanged.

Red: <= 10,000 L; otherwise orange below 60% capacity, yellow 60% to below 80%, green 80% or above. Grey: unconfirmed. Refresh checks latest saved data and the page refreshes every minute. Public GET endpoints are uncached and return only opted-in, active, non-archived outlets. Public browsing doesn't access the auth provider or send credentials.

The additive 0048 migration creates only publication metadata. It never enables an outlet automatically, and rollout may show an empty directory until an authorized manager publishes an outlet.
