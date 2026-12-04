# Barbering school package export

**PROPOSED — NOT APPROVED. Not submitted. Not Board approval. Not ETPL. Not PCS.**  
**Flag:** `IFCDC_EDUCATION_CENTER_ENABLED` default **false**. Founder/owner preview can still export.  
**AURA_EXECUTIVE_TASKS_ENABLED** remains default **false**.

## What it does

Founder button on `/hq/education/schools/barbering`: **Export Complete Barbering School Package (PDF + Word)**.

- Reads **all nine** Founder-saved administrative sections from `hq_edu_admin_plans.body_json.domains` for `school_slug = barbering` only.
- Does **not** overwrite Founder plan JSON. Does **not** write Technology `pcsPackage`. Does **not** delete `hq_edu_pcs_exports`.
- Writes a **new** versioned snapshot + PDF + DOCX under `IFCDC_DATA_DIR/education-school-package-exports/barbering/{versionId}/` and `hq_edu_school_package_exports` (`pathway = board_cosmetology`). Independent of Technology PCS version numbers.
- Every page: **PROPOSED — NOT APPROVED**. Cover, TOC with page numbers, supporting-document checklist, N.J.A.C. 13:28-6.2 Board school-license outstanding items.
- 900-hour curriculum is **validated** by summing all Founder-saved subject hours (17 subjects), not the first table cell (10). Official N.J.A.C. 13:28-6.29B breakdown is **243 theory + 657 practical = 900**. Founder-saved hours are **compared, never rewritten**.
- AURA Board checklist is **deduplicated** to unique actionable requirements. BRC, bond, Board license, and SAM stay incomplete unless an independently verified HQ artifact exists.
- PDF/Word TOC page numbers follow the laid-out package. Word numbered lists **restart in each independent section**.
- Payroll language is plain text: "Restricted grant funds may only pay authorized and allowable payroll expenses."
- Grant Center sees proposed **$441,750** and prioritized **$211,200** HR/payroll as **research input** (`awarded: false`, `received: false`). Never awarded or received.
- IFCDC Barbers App is a **supplemental educational resource** link (`/app/barbershop`, workspace `Apps/IFCDC-BARBERS-APP/`). Booking, payments, and storefront are **not modified**.

## API

| Method | Path |
|---|---|
| POST | `/api/hq/education/schools/barbering/package/export` |
| GET | `/api/hq/education/schools/barbering/package/exports` |
| GET | `/api/hq/education/schools/barbering/package/exports/:versionId/pdf` |
| GET | `/api/hq/education/schools/barbering/package/exports/:versionId/docx` |
| GET | `/api/hq/education/aura/board-readiness?school=barbering` |

Technology PCS routes are unchanged:

| Method | Path |
|---|---|
| POST | `/api/hq/education/schools/technology/pcs-package/export` |
| GET | `/api/hq/education/schools/technology/pcs-package/exports/:versionId/{pdf\|docx}` |

## Official 900-hour finding

**Verified 2026-12-04:** New Jersey barber course is **900 hours** (243 theory + 657 practical).

- N.J.A.C. 13:28-6.29B: https://www.law.cornell.edu/regulations/new-jersey/N-J-A-C-13-28-6-29B
- N.J.A.C. 13:28-1.1(e)1.iii (900-hour course for barber license): https://www.law.cornell.edu/regulations/new-jersey/N-J-A-C-13-28-1-1
- Board home (fetched): https://dca.njoag.gov/cos/
- Board school certification PDF (900-hour barbering course): https://www.njconsumeraffairs.gov/cos/Applications/Certificate-Cosmetology-Hairstyling-School.pdf
- School license application procedure N.J.A.C. 13:28-6.2: https://www.law.cornell.edu/regulations/new-jersey/N-J-A-C-13-28-6-2

This HQ package is **not** a Board filing and does **not** invent Board approval.

## Generalization to Cosmetology

`exportSchoolPackage(schoolKey)` + `pathway: pcs | board_cosmetology`.

- `technology` → existing PCS exporter / `hq_edu_pcs_exports`
- `barbering` → Board exporter / `hq_edu_school_package_exports`
- `cosmetology` → **same Board engine** (schoolKey accepted). HTTP/UI remain **ON HOLD** so the system is not duplicated.

## Tests

`npm run test:hq-education-barbering-package-export`  
`npm run test:hq-education-pcs-package-export`

**Not merged. Not production deployed. Not a Board/NJ submission. PR #93 / AT-30 untouched.**
