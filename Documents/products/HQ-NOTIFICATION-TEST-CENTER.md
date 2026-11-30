# HQ Notification Test Center

**Product:** IFCDC Headquarters  
**HQ route:** `/hq/notifications` (Founder panel inside the existing Notifications module)  
**API:** `/api/hq/notifications/test-center`, `/test`, `/test-all`  
**AURA:** `hq_notification_test_status`, `hq_notification_test`, `hq_notification_test_all`

## Purpose

Founder-authorized **TEST — IFCDC HQ** sends on email (Postmark), SMS (Twilio), and in-app (HQ SQLite queue). Results are real execution records (status, provider ids, timestamps), not engineering-runner capability descriptions.

AURA calls these HQ tools **directly**. They are **not** routed through `auraRunnerBridge` and do not expand runner permissions.

## Channel matrix

| Channel | Support | Provider | Delivered only when |
|---|---|---|---|
| email | supported | HQ Postmark | Never from accept-only; `provider_accepted` when Postmark returns a MessageID |
| SMS | supported | HQ Twilio | Only if Twilio status is `delivered` |
| in-app | supported | HQ notification queue | Queue insert id is the receipt |
| mobile push | **unsupported** | none | Never faked |

## Guards

- Founder-only mutations (staff 403, unauth 401)
- Test All requires `confirm: true`
- 60s cooldown per channel, in-flight lock, idempotency keys
- Separate `notification_test_*` tables; **does not** write `hq_ip_deadline_alerts`
- Does not call TSDR/ODP; deadline display is read-only from the IP engine (calculated Apr. 13, 2027 vs Founder-confirmed NOA; 30/14/7 windows)
- Public mark **IFCDC℠**, serial **99748115**, no ®, no filings, no payments

## Architecture freeze

No new `@ifcdc` package, microservice, or top-level folder. Uses existing `@ifcdc/notifications` plus HQ Postmark/Twilio already wired in HQ.
