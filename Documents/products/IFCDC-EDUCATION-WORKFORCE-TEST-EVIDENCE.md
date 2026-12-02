# Education Center — isolated test evidence

**Not production-ready.** Flag default false. Isolated DB under `.edu-isolated-testdb/` (gitignored). AT-30 / PR #93 / production HQ / prod SQLite / Barbers backend / Render yaml **not used**.

Command: `tsx --test script/hq-education-workforce-center.test.ts`

| Test | Result |
|---|---|
| Feature flag defaults false; productionReady false; EIN 47-3125994; NJ 0400724318 | pass |
| Legal identity one Center, formed 2015-02-13 | pass |
| RBAC: barber cannot access `/hq/education` or SIS; executive cannot Founder-approve | pass |
| Activation gates: enrollment, live tuition (paymentsInvoked false), official transcript, credentials, state-approved copy blocked | pass |
| PCS does not cover Board barber 900h / cosmo 1200h / Board bond / 2750 sq ft | pass |
| Functional clock hours + dashboard modules | pass |
| Grant Center read + packet rows; received false; restricted ≠ payroll; no pre-award spend | pass |
| Isolated backup restore round-trip (3 synthetic students) | pass |
| Mobile flexWrap tabs; `bookings.routes.ts` has no education tables; render.yaml has no education flag | pass |

**Screenshots:** not captured. Isolated review did not start a local HQ HTTP server (avoids AT-30 pid 39736 and production). UI is Founder/HQ-staff gated; a screenshot without a session would only show login.

**9/9 tests passed.**
