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
- Preserves the original trade `occurredAt`
- Authenticates a fresh `deliveredAt` and rejects delivery timestamps outside the 15-minute replay window
- Accepts queued events after a temporary outage even when the original trade is older than 15 minutes
- Records each `eventId` once and does not send a second Founder notice for the same event
- Ignores a delayed snapshot that is older than the current Headquarters snapshot
- Places no brokerage orders

The 4:15 PM New York report keeps V5 HMAC activity in section 1 and experimental paper performance in section 2. Engineering tests and shadow results stay excluded.

## Holds

- Production is not deployed by this pull request.
- The paper account is not reset.
- Credentials are unchanged.
- Real-money trading remains blocked.
- Nonprofit funds are not accessed.
