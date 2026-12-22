# AURA Capital — experimental paper notification and reporting integration

**Status:** Prepared for Founder deployment authorization. Not deployed.  
**Base:** production `e2144e6`  
**HQ experimental execution:** `AURA_CAPITAL_EXPERIMENTAL_HQ_EXECUTION=false`  
**Live brokerage:** `LIVE_TRADING_HARD_BLOCK=true`

## What this change does

Authenticated Dell experimental paper events can be recorded by Headquarters and delivered through the existing Founder-only SMS, email, and in-app path.

The experimental webhook:

- Requires HMAC over the original raw body
- Rejects passphrase-only authentication
- Rejects stale `occurredAt` values outside the 15-minute replay window
- Records each `eventId` once
- Places no brokerage orders

The 4:15 PM New York report keeps V5 HMAC activity in section 1 and experimental paper performance in section 2. Engineering tests and shadow results stay excluded.

## Holds

- Production is not deployed by this pull request.
- The paper account is not reset.
- Credentials are unchanged.
- Real-money trading remains blocked.
- Nonprofit funds are not accessed.
