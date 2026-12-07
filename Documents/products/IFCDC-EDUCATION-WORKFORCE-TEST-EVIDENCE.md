# Education Center — isolated test evidence

**Not production-ready.** Flag `IFCDC_EDUCATION_CENTER_ENABLED` default **false**. Isolated DB under `.edu-isolated-testdb/` (gitignored). Isolated visual review used port **15194** and `.edu-visual-review/` only. AT-30 / PR #93 / production HQ / prod SQLite / Barbers backend / Render yaml **not used**.

Command: `node --import tsx --test --test-concurrency=1 script/hq-education-workforce-center.test.ts`

| Test | Result |
|---|---|
| Feature flag defaults false; productionReady false; EIN 47-3125994; NJ 0400724318; 2027 annual report Founder-verified; BRC/standing/SAM UNVERIFIED | pass |
| Legal identity one Center, formed 2015-02-13 | pass |
| Disabled flag does not seed synthetic students | pass |
| RBAC: barber cannot access `/hq/education` or SIS; finance cannot read student records or Aura SIS; executive cannot Founder-approve | pass |
| AURA intelligence (dashboard, `/aura`, org memory, grant info) respects faculty/finance/compliance SIS RBAC | pass |
| Activation gates: enrollment, live tuition (paymentsInvoked false), official transcript, credentials, state-approved copy blocked | pass |
| PCS does not cover Board barber 900h / cosmo 1200h / Board bond / 2750 sq ft | pass |
| School-specific approval isolation: Technology bound approval does not activate Barbering | pass |
| Nonempty placeholder text such as “approved” is not authentic regulatory evidence | pass |
| Global software flags never imply school+campus+program regulatory approval | pass |
| Functional clock hours + dashboard modules | pass |
| Invalid student id, cross-program hours, bad dates, >12h, duplicate attendance rejected | pass |
| Grant Center schema-aware read; fixtures excluded; moneyStatus potential vs awards vs received; independent school budgets; query failure surfaces | pass |
| Isolated backup restore to recovery DB; checksums; complete expected schemas; exact student/enrollment/audit IDs; production path refused | pass |
| HTTP: unauthenticated 401; Founder GET `/dashboard` and `/grants` preview while flag is false; students/attendance 404; finance dashboard 404; finance 403 on SIS export when flag on | pass |
| School admin portals: clickable HQ routes; Founder GET/PUT `/schools/:schoolKey/plan` persists independently; unauth 401; non-Founder 403; flag-off SIS/enrollment stay 404 | pass |
| Technology PCS package: 10 sections, 12:41-2.3 citations, Founder save/reload; Barbering/Cosmetology ON HOLD; finance cannot write | pass (18/18 suite) |
| Mobile flexWrap tabs; `bookings.routes.ts` has no education tables; render.yaml has no education flag | pass |

**Screenshots** (isolated local HQ `:15194`, not production, not AURA overlay-only):

- `Documents/products/ifcdc-school/review-screenshots/education-sis-desktop.png`
- `Documents/products/ifcdc-school/review-screenshots/education-sis-mobile.png`
- `Documents/products/ifcdc-school/review-screenshots/education-grants-desktop.png`
- `Documents/products/ifcdc-school/review-screenshots/education-grants-mobile.png`
- `Documents/products/ifcdc-school/review-screenshots/education-compliance-desktop.png`
- `Documents/products/ifcdc-school/review-screenshots/education-compliance-mobile.png`
- `Documents/products/ifcdc-school/review-screenshots/education-curriculum-desktop.png`
- `Documents/products/ifcdc-school/review-screenshots/education-curriculum-mobile.png`
- `Documents/products/ifcdc-school/review-screenshots/education-school-admin-desktop.png`
- `Documents/products/ifcdc-school/review-screenshots/education-school-admin-mobile.png`
- `Documents/products/ifcdc-school/review-screenshots/education-center-desktop.png`
- `Documents/products/ifcdc-school/review-screenshots/education-center-mobile.png`
- `Documents/products/ifcdc-school/review-screenshots/education-center-mobile-schools.png`

**16/16 tests passed** on isolated branch `hq/education-center-founder-preview` (rebased onto `origin/main` with Founder-only preview; flag still default false).

**CI (PR #94, `cc997cf`):**
- build pass: https://github.com/IFCDC9/IFCDC/actions/runs/46978714020/job/143813413648
- grants-qa pass: https://github.com/IFCDC9/IFCDC/actions/runs/46978714020/job/143814344284
- run: https://github.com/IFCDC9/IFCDC/actions/runs/46978714020

**Remaining UNVERIFIED:** BRC, certified corporate standing, SAM. Three schools **PROPOSED — NOT APPROVED**. No PCS, ETPL, or Board school license.

**Not production-ready.** Do not merge, deploy, enable the flag in production, submit agencies, or spend.
