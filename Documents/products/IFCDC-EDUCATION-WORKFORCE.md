# IFCDC Education & Workforce Development Division

**Status:** Isolated HQ review module. **Not production-ready.** See `Documents/products/IFCDC-EDUCATION-ACTIVATION-BLOCKERS.md`.  
**Watermark:** **PROPOSED — NOT APPROVED**  
**Flag:** `IFCDC_EDUCATION_CENTER_ENABLED` default **false** — **do not enable** in production  
**Route:** `/hq/education` (Founder-only internal preview with HQ auth; flag stays off)  
**School portals:** `/hq/education/schools/technology` · `/hq/education/schools/barbering` · `/hq/education/schools/cosmetology`  
**Technology PCS workspace:** `/hq/education/schools/technology` → **PCS Application Package** (Founder save into `hq_edu_admin_plans.pcsPackage`). **Export Complete PCS Package** writes versioned PDF/DOCX only (`hq_edu_pcs_exports`). **100% online proposed.** Not submitted.  
**Barbering:** Board-pathway **proposed package export** (nine Founder-saved admin sections → versioned PDF/Word). Still **ON HOLD** for Board submission. Cosmetology export UI remains **ON HOLD**; engine accepts `schoolKey=cosmetology`.  
**Legal identity:** Imperial Foundation Community Development Center, NJ Entity ID **0400724318**, formed **2015-02-13**, EIN **47-3125994**. No second corporation. No second EIN.  
**Founder-verified:** NJ **2027 annual report filed 2026-12-02**. **BRC, certified standing, and SAM remain UNVERIFIED** (not implied by the annual report).

This file is Founder review documentation. It does **not** submit NJ PCS, ETPL, or Board applications; collect tuition; issue credentials; contact agencies; enable production flags; or merge itself.

## Safe release plan (three schools remain PROPOSED)

| Layer | Technology | Barbering | Cosmetology |
|---|---|---|---|
| **Founder HQ preview** (`/hq/education` + per-school portals, HQ login) | Proposed admin plan for Technology only | Proposed admin plan for Barbering only | Proposed admin plan for Cosmetology only |
| **Public / enrollment / tuition / transcripts / credentials** | Disabled | Disabled | Disabled |
| **Activation** | Blocked until authentic PCS + ETPL evidence + Founder auth **for that school+campus+program** | Blocked until authentic Board school license evidence + Founder auth | Blocked until authentic Board school license evidence + Founder auth (PCS does **not** cover) |

Do **not** treat this preview as school approval, licenses, ETPL, NJ Board of Cosmetology approval, enrollment, live tuition, official transcripts, credentials, or real student records.

## Phased plan

1. **Phase 0 — Isolation:** Worktree from `origin/main`. Flag off. Additive SQLite only. Synthetic students.
2. **Phase 1 — Catalog:** Three proposed schools (Technology, Barbering, Cosmetology) plus campus/program schema for later schools.
3. **Phase 2 — Operations:** Admissions (internal), SIS, LMS-lite, curriculum, schedules, attendance/clock hours, exams, faculty records.
4. **Phase 3 — Gates:** Public enrollment, live tuition, official transcripts, credentials, “state approved” copy blocked until verified regulatory + Founder flags — and even then software flags are **not** a NJ license.
5. **Phase 4 — Funding:** Per-school startup **categories** + Grant Center allowable-cost **assessment**. Packet + Grant Center rows if present. Restricted ≠ payroll. No pre-award spend.
6. **Phase 5 — Review PR:** Tests + optional local screenshots. **Do not merge, deploy, or classify production-ready.**

## Architecture (HQ-only)

Freeze-safe: no new `@ifcdc/*` packages, microservices, or top-level folders.

| Surface | Path |
|---|---|
| Flag | `server/hq/educationFlag.ts` |
| Schema | `server/hq/educationSchema.ts` |
| Engine | `server/hq/educationCenterEngine.ts` |
| API | `server/routes/education.routes.ts` → `/api/hq/education` |
| UI | `client/src/pages/hq/EducationWorkforcePage.tsx` · `EducationSchoolAdminPage.tsx` |
| School plan API | `GET/PUT /api/hq/education/schools/:schoolKey/plan` (Founder mutate) |
| Plan table | `hq_edu_admin_plans` (existing education schema; Technology `pcsPackage` JSON) |
| PCS export table | `hq_edu_pcs_exports` (Technology only; never deletes prior versions) |
| Board package table | `hq_edu_school_package_exports` (`pathway=board_cosmetology`; Barbering versions independent of PCS) |
| PCS export API | `POST /api/hq/education/schools/technology/pcs-package/export` · `GET .../pcs-package/exports` · `GET .../exports/:versionId/{pdf\|docx}` |
| Barbering export API | `POST /api/hq/education/schools/barbering/package/export` · `GET .../package/exports/:versionId/{pdf\|docx}` |
| RBAC | `hq.education` (operate) · Founder/owner only to save proposed plans |

Reuse: `@ifcdc/auth` via HQ JWT, notifications (audit/held — no public enrollment mail), Grant Center read, HR/people links, finance categories, compliance module links, documents, intake **privacy-separated** (no medical/intake table joins), AURA org memory, Founder approvals.

## Regulatory (separate pathways)

| School | Regulator | Hours / bond / fee (official or Unknown) |
|---|---|---|
| Technology | NJ PCS (N.J.A.C. 12:41) + NJDOE 6A:19-7 + ETPL after approval | Fee **$1,150**/site (12:41-2.2(f)); bond face **$20,000**; ETPL **false** now |
| Barbering | NJ State Board of Cosmetology and Hairstyling N.J.A.C. **13:28** | **900** hours (13:28-6.29B); school app fee **$250**; initial school license **$300** year-1; bond **$20k / $30k / $40k** by weekly enrollment (13:28-6.37); facility **≥2,750 sq ft** (13:28-6.7) |
| Cosmetology | Same Board, **not** PCS | **1,200** hours (13:28-6.29); same Board fees/bond/facility |

**PCS technology approval does not cover barbering or cosmetology.** Board landing `https://www.njconsumeraffairs.gov/cos` returned a browser check this session; application PDF + LII N.J.A.C. 13:28 used.

## Integration matrix

| System | Mode |
|---|---|
| Grant Center | **Read** opportunities/awards as stored; never auto-submit |
| AURA memory | Read facts; no invented awards |
| HR / People | Faculty credential **notes** only; no fake licenses |
| Finance | Budget **categories**; no live tuition collection |
| Compliance / Documents | Linked from UI; no filings |
| Intake | Isolated; student SIS is not public intake and not medical |
| Barbers App | **Supplemental educational resource** linked from Barbering portal (`/app/barbershop`, `Apps/IFCDC-BARBERS-APP/`). Booking, payments, storefront **not modified** |
| Payments / Stripe | **Not invoked** for tuition |
| Render yaml | **Not modified** |

## Funding framework

Startup lines are **categories**. Official amounts cited where the rule states them; all other amounts **Unknown**. Grant rows: requested vs awarded vs received vs unfunded. Packet includes EPA-OW-OWM-26-03 (**deadline past**, not school), Monmouth NO-GO, MLK drafts, WIOA/ETPL **blocked**. Restricted awards ≠ payroll.

## Tests

`script/hq-education-workforce-center.test.ts` — isolated `.edu-isolated-testdb`. Covers AURA education RBAC, authentic regulatory evidence (placeholder “approved” rejected), school+campus+program indicators vs global flags, isolated backup checksums/schema/exact IDs, Grant Center read, SIS validation, clickable independent school portals, Founder proposed-plan save/reload, **Technology PCS package sections + Founder save**, **Export Complete PCS Package button**, Barbering/Cosmetology hold, 401/403, flag-off Founder preview without live enrollment, mobile wrapping CSS, Barbers booking untouched.

`script/hq-education-pcs-package-export.test.ts` — Founder export reads `hq_edu_admin_plans` (not markdown fixtures), does not overwrite Founder JSON, versions increment, unauth 401, Founder 200 with flag off, PROPOSED watermark, all 10 sections, AURA/Grant Center read-only hooks.

Evidence: `Documents/products/IFCDC-EDUCATION-WORKFORCE-TEST-EVIDENCE.md`. Isolated walkthroughs on port **15194**.

**Remaining UNVERIFIED:** BRC, certified standing, SAM. Schools remain **PROPOSED — NOT APPROVED**.

**Not production-ready.**
