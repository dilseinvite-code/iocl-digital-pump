# WhatsApp Cloud API — Phase 2A: connection and one-time sandbox test

## Boundary

Phase 1 remains the hierarchy-scoped Documents → WhatsApp Alerts preview.
This phase adds a global-admin-only Cloud API setup panel, masked status, read-only Meta phone ID verification, a no-send dry-run, and a one-time fixed hello_world template test. It does not send operational data, automatically select recipients, schedule messages, approve templates, or interpret provider acceptance as delivery.

No IOCL production credentials, recipient numbers or messages belong in git, browser variables, screenshots or support chats.

## Meta setup

1. Use the IOCL-authorised Meta Business portfolio and a developer app with WhatsApp Cloud API.
2. In the app's WhatsApp API Setup view, use the Meta-provided **test** phone number and add/verify a consenting test recipient. Copy the test phone number **ID** (not its display number), the access token and the currently supported graph version displayed in the API example.
3. Use an access token with WhatsApp messaging permissions and access to the test number; a phone-number metadata check also requires appropriate asset access. Temporary test tokens expire. Do not use a production sender or employee roster here.
4. [Official API overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/) shows the hello_world template payload; [template requirements](https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/message_templates/) explain approval and account permissions.

## Worker environment (not Vercel or VITE_*)

Use secrets/variables in the Cloudflare Worker configuration; never commit values.
The default absence of bindings is disabled. Set only the following for sandbox:
- WHATSAPP_MODE = sandbox
- WHATSAPP_GRAPH_API_VERSION = version from Meta API Setup (format vNN.0)
- WHATSAPP_ACCESS_TOKEN = secret (server-only)
- WHATSAPP_TEST_PHONE_NUMBER_ID = test sender numeric phone-number ID
- WHATSAPP_TEST_RECIPIENT = one explicitly consented, Meta-verified international test number
- WHATSAPP_ENABLE_TEST_SEND = false initially
- WHATSAPP_TEST_RUN_ID = unique random run ID of 16–80 letters, digits, underscores or hyphens (required only for sending)

The Express local server deliberately has no provider bindings; use a dedicated Worker sandbox environment and test fixtures for rehearsal.

## Release and test order

1. Review PR and pass CI. Vercel deploys the frontend; Worker code must be separately released. No production deployment or migration is performed by this PR.
2. In isolated staging, apply only `migrations/additive/0046_whatsapp_sandbox_tests.sql` and inspect the resulting table. The table stores a run ID, global-admin actor, timestamps, outcome and (on acceptance) provider message ID — never phone numbers, message content, tokens or outlet data.
3. Configure the above server bindings in staging. Open Documents → WhatsApp Alerts → Cloud API Admin setup. Check setup, inspect the masked recipient, verify Meta connection. Verification is read-only and does not guarantee messaging permission/delivery.
4. With the recipient's consent and explicit approval to send one sandbox message, set WHATSAPP_ENABLE_TEST_SEND=true and a fresh unique WHATSAPP_TEST_RUN_ID. Recheck status, verify the connection, then explicitly confirm and click Send one test message. The caller cannot supply phone/template/text.
5. A durable atomic INSERT reserves the run before any network call. Concurrent requests, replay, timeout, or crash cannot send a second message for the same run. An uncertain outcome remains consumed: inspect Meta/recipient before authorising a new run. Do not rotate the run ID merely to retry a timeout. Disable test sending after the test.
6. ACCEPTED means Meta accepted the request, **not** delivered/read. REJECTED means explicit provider error. UNKNOWN/RESERVED require manual reconciliation. Webhook delivery tracking is a later phase.
7. Any release into production, production credential setup, and additive production migration must be separately authorised and rehearsed. Without a ledger, test sending fails closed.

## Next phase: production alerts (not yet implemented)

IOCL approval and consent; explicit recipient-to-active-scope mapping; server-side authorised alert recomputation; approved utility templates and language variants; scheduling in IST; durable outbox/deduplication, delivery webhooks and signature verification; retry/escalation policy; audit/retention and billing controls. Never send arbitrary browser-supplied data or use the sandbox route as a production dispatcher.
