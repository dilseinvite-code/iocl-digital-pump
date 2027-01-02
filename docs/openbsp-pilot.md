# OpenBSP hosted pilot — COCO 33 / COCO 56

This reuses the existing WhatsApp Alerts screen and existing D1 database. No new application database, no automated sends, no group broadcasts, no inbound chat or AI access. All existing draft/report behavior remains.

## Activation (global admin / deployment owner)
1. Sign in at https://web.openbsp.dev, create an organization and connect the authorized Business WhatsApp number using Embedded Signup. Use an organization-scoped **member** API key (read/send).
2. In WhatsApp Manager/OpenBSP, get Meta approval for a utility template with five positional plain-text body variables, in EXACT order:
   `Outlet RO {{1}}: As of {{2}}, {{3}} recorded compliance action items require review. For business date {{4}}, {{5}} recorded operational exception types require review. Sign in to https://robuddies.in to review authorised records.`
   Wording is proposed; approval is not guaranteed. No-entry and unknown data are not sent as failures. Finance statuses are excluded from outbound operational counts.
3. Apply only `migrations/additive/0063_openbsp_pilot.sql` to the existing D1 using the normal approved deployment workflow. Deploy Worker. Do not reset or seed.
4. Configure the following via Worker **secrets**, not frontend, GitHub commits or chat:
   - OPENBSP_PUBLISHABLE_KEY (public project key required by provider)
   - OPENBSP_API_KEY (organization member key)
   - OPENBSP_ORGANIZATION_ID (UUID)
   - OPENBSP_PHONE_NUMBER_ID (Meta phone number ID, not the phone)
   - OPENBSP_TEMPLATE_NAME (approved template name)
   - OPENBSP_TEMPLATE_LANGUAGE (e.g. en_US; matches approval)
   - OPENBSP_RECIPIENTS (JSON keyed by RO code only, e.g. `{"394535":{"phone":"<bare international digits>","optedIn":true}}`; COCO 56 RO 369465; use only recipients verified to be authorized for the specific outlet and with recorded WhatsApp consent; remove on opt-out)
   - OPENBSP_MONTHLY_LIMIT (integer 1–60, default 30; a count of attempts, NOT a currency cap)
   - OPENBSP_ENABLED (set to true LAST after reviewing data processing approval, template, consent, charges and scope; absent or false disables)
5. Open Notifications → WhatsApp Alerts → select one pilot outlet → Check pilot & preview → verify masked number and counts → explicitly confirm one send. Provider acceptance is not delivery confirmation: check OpenBSP dashboard. If an attempt is reserved/unknown do NOT retry manually without reconciliation. Every attempt including unknown counts against the monthly limit.
6. Disable immediately by setting OPENBSP_ENABLED=false. No provider credentials are stored in D1 or the browser. Only RO code, dates and counts plus the approved recipient address are sent to OpenBSP. The D1 ledger records the actor, date, counts, state and provider ID, not the phone or secrets.

Official integration: https://github.com/matiasbattocchia/open-bsp-api/blob/main/INTEGRATING.md and https://github.com/matiasbattocchia/open-bsp-api/blob/main/MIGRATING_FROM_TWILIO.md. Hosted OpenBSP uses official WhatsApp Business APIs; provider/Meta charges can apply. Production live test requires authorized account credentials, approved template and opt-in. No guarantee of monetary cap.
