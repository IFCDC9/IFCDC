# HQ Notification Test Center

**Product:** IFCDC Headquarters  
**HQ route:** `/hq/notifications` (Founder panel inside the existing Notifications module)  
**API:** `/api/hq/notifications/test-center`, `/test`, `/test-all`, `/test/:id/refresh-status`  
**AURA:** `hq_notification_test_status`, `hq_notification_test`, `hq_notification_test_all`, `hq_notification_test_refresh`

## Purpose

Founder-authorized **TEST — IFCDC HQ** sends on email (Postmark), SMS (Twilio), and in-app (HQ SQLite queue). Results are real execution records (status, provider ids, timestamps), not engineering-runner capability descriptions.

AURA calls these HQ tools **directly**. They are **not** routed through `auraRunnerBridge` and do not expand runner permissions.

## Channel matrix

| Channel | Support | Provider | Delivered only when |
|---|---|---|---|
| email | supported | HQ Postmark | Never from accept-only; `provider_accepted` when Postmark returns a MessageID |
| SMS | supported | HQ Twilio | Only if Twilio status is `delivered` |
| in-app | supported | HQ notification queue | Distinct: queued, available in Founder inbox, delivered, read — never collapsed |
| mobile push | **unsupported** | none | Never faked |

## Guards

- Founder-only **reads and** mutations for test history, test inbox, and status refresh (staff 403, unauth 401)
- Test All requires explicit Founder `confirm: true`. Status inquiries (“did it send?”, “what is notification status”), negatives (“don’t send”, “do not test”), and hypotheticals (“if I confirmed”, “would you send”) never execute email/SMS/in-app/push
- Channel reservation (`BEGIN IMMEDIATE` + unique row) is acquired before async provider checks. Interrupted reservations expire without automatically resending; Founder may retry explicitly
- Postmark delivery is parsed from GetOutboundMessageDetails `MessageEvents` (never from `Status: Sent` alone). Twilio delivery is parsed from Message `status` / `sid` / `dateSent` / `errorCode`. Unknown shapes stay **unverified**
- Failed status refresh stores `refresh_error` and keeps the last verified receipt/status
- Missing Postmark/Twilio credentials report **Not Configured** or **Unverified**, never **Configured**
- Founder-targeted tests never appear in unauthorized staff inboxes
- Read-only delivery-status refresh via stored Postmark/Twilio ids — no resend; unsupported without an id
- 60s cooldown per channel, in-flight lock, idempotency keys
- Separate `notification_test_*` tables; **does not** write `hq_ip_deadline_alerts`
- Does not call TSDR/ODP; deadline display is read-only from the IP engine (calculated Apr. 13, 2027 vs Founder-confirmed NOA; 30/14/7 windows)
- Public mark **IFCDC℠**, serial **99748115**, no ®, no filings, no payments

## Architecture freeze

No new `@ifcdc` package, microservice, or top-level folder. Uses existing `@ifcdc/notifications` plus HQ Postmark/Twilio already wired in HQ.
