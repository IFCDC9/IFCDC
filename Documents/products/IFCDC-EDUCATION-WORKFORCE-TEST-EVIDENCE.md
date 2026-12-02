# Education Center — isolated test evidence

**Not production-ready.** Flag default false. Isolated DB under `.edu-isolated-testdb/` (gitignored). AT-30 / PR #93 / production HQ / prod SQLite / Barbers backend / Render yaml **not used**. Isolated visual review used port **15194** and `.edu-visual-review/` only.

Command: `node --import tsx --test --test-concurrency=1 script/hq-education-workforce-center.test.ts`

| Test | Result |
|---|---|
| Feature flag defaults false; productionReady false; EIN 47-3125994; NJ 0400724318; 2027 annual report Founder-verified; BRC/standing/SAM UNVERIFIED | pass |
| Legal identity one Center, formed 2015-02-13 | pass |
| Disabled flag does not seed synthetic students | pass |
| RBAC: barber cannot access `/hq/education` or SIS; finance cannot read student records or Aura SIS; executive cannot Founder-approve | pass |
| Activation gates: enrollment, live tuition (paymentsInvoked false), official transcript, credentials, state-approved copy blocked | pass |
| PCS does not cover Board barber 900h / cosmo 1200h / Board bond / 2750 sq ft | pass |
| School-specific approval isolation: Technology bound approval does not activate Barbering | pass |
| Functional clock hours + dashboard modules | pass |
| Invalid student id, cross-program hours, bad dates, >12h, duplicate attendance rejected | pass |
| Grant Center schema-aware read; fixtures excluded; moneyStatus potential vs awards vs received; independent school budgets; query failure surfaces | pass |
| Isolated backup restore to recovery DB; exact student/enrollment/audit records; production path refused | pass |
| HTTP: unauthenticated 401; disabled data routes 404 except `/status`; finance 403 on SIS export | pass |
| Mobile flexWrap tabs; `bookings.routes.ts` has no education tables; render.yaml has no education flag | pass |

**Screenshots** (isolated local HQ `:15194`, not production):

- `Documents/products/ifcdc-school/review-screenshots/education-center-desktop.png`
- `Documents/products/ifcdc-school/review-screenshots/education-center-mobile.png`
- `Documents/products/ifcdc-school/review-screenshots/education-center-mobile-schools.png`

**13/13 tests passed.**

**Not production-ready.** Do not merge, deploy, enable the flag in production, submit agencies, or spend.
