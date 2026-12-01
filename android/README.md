# IOCL Reports for Android — initial internal pilot

This companion is for authorized **report retrieval only**. Data entry, corrections, payment collection, stock/financial reconciliation, approvals, and user management remain in the existing website.

## First version
- Same account, hierarchy, live source data, and report permissions.
- Outlet selector with search by RO code/name/region.
- Daily DSR (detailed), monthly DSR (consolidated), monthly operations.
- PDF uses the existing report generators; genuine Excel XLSX includes status, blanks for unrecorded readings, product quantities, tanks/nozzles and relevant summary sheets. Export generation uses the just-retrieved snapshot.
- Dates are business dates in IST. Current-month exports stop at today.
- Android's user-selected document picker saves the file without broad storage permissions.

## Architecture / security
The app packages a local report interface (not the website). Android's native HTTPS client only talks to the existing configured Worker URL and disallows redirects. No proxy, domain alias, VPN, or firewall bypass is introduced. Use only on an organization-approved device/network. The API uses the existing login path with a mobile mode; the resulting distinct token is server-side allowlisted to report reads and logout. No new database or schema migration. Every read rechecks role, permissions, session and outlet scope (including archive exclusion). The mobile session stays in memory and is not a normal website session. Report files are sensitive; users are responsible for authorized storage and sharing.

## Build and test
Android 8.0+; updated Android System WebView recommended. From the root:
```sh
bun install --frozen-lockfile
bunx esbuild android/web/app.js --bundle --platform=browser --format=iife --target=chrome90 --minify --outfile=android/app/src/main/assets/app.js
gradle -p android :app:assembleDebug
```
JDK 17, Gradle 8.9, SDK platform 35. CI uploads an internal-debug APK. It must be tested on an approved Android device; debug builds aren't for public distribution. For organization-wide rollout, use an organization-managed, securely held release signing key and managed distribution. The associated server changes must be deployed before sign-in will work.

## Acceptance
Test each hierarchy role with its own account, out-of-scope access denied, missing dates explicitly shown, PDF and XLSX matching website data, file picker saves both formats, logout revokes token, mobile token cannot mutate entries. Existing web login and normal operations must continue unchanged.
