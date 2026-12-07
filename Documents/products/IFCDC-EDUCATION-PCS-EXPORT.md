# Technology PCS complete package export

**PROPOSED — NOT APPROVED. Not submitted. Not Board approval. Not ETPL.**  
**Flag:** `IFCDC_EDUCATION_CENTER_ENABLED` default **false**. Founder/owner preview can still export.  
**AURA_EXECUTIVE_TASKS_ENABLED** remains default **false**. This work does not enable it.

## What it does

Founder button on `/hq/education/schools/technology` → **PCS Application Package**: **Export Complete PCS Package (PDF + DOCX)**.

- Reads **all ten** saved sections from `hq_edu_admin_plans.body_json.pcsPackage` only.
- Does **not** overwrite Founder plan JSON. Markdown fixtures are not used as export source.
- Writes a **new** versioned snapshot + PDF + DOCX under `IFCDC_DATA_DIR/education-pcs-exports/{versionId}/` and `hq_edu_pcs_exports`. Prior versions are never deleted.
- Every page/header: **PROPOSED — NOT APPROVED**. Cover, table of contents, supporting-document checklist, outstanding requirements (`11-outstanding-requirements.md` + empty/Unknown plan fields).
- Authenticated HQ download (`Content-Disposition: attachment`). Unauth **401**. Non-founder mutate/download **403** when the module is reachable; Barbering **PCS** export remains **403** (Board package uses `/package/export` instead). Cosmetology package UI remains ON HOLD.

## API

| Method | Path |
|---|---|
| POST | `/api/hq/education/schools/technology/pcs-package/export` |
| GET | `/api/hq/education/schools/technology/pcs-package/exports` |
| GET | `/api/hq/education/schools/technology/pcs-package/exports/:versionId/pdf` |
| GET | `/api/hq/education/schools/technology/pcs-package/exports/:versionId/docx` |
| GET | `/api/hq/education/aura/pcs-readiness` (AURA desk **read** checklist; `autoSubmit: false`) |
| GET | `/api/hq/education/grants` includes `pcsGrantResearchInput` (`mode: GRANT RESEARCH INPUT`, `autoApply: false`) |

## Branding

HQ black `#0a0a0a` and gold `#f5c842` / `#d4af37`. PDF embeds OFL Noto Sans (`server/hq/fonts/`) with encoding-safe punctuation mapping so em-dashes/smart quotes are not Helvetica `?`. Word Calibri with ListParagraph bullets. Libraries: `pdf-lib`, `@pdf-lib/fontkit`, `docx` (OSS). No paid PDF/DocuSign APIs.

## AURA + Grant Center

- AURA education/grant desk **reads** application-readiness checklist status. Empty / Unknown / UNVERIFIED / outstanding items are **incomplete**. Founder-saved text is not a complete regulatory filing. Does **not** auto-submit.
- Supporting documents are independently classified (`missing` / `uploaded-unverified` / `founder-attested` / `independently-verified`). BRC, bond, ETPL, and SAM stay missing/unverified unless HQ stores independently verified evidence.
- Grant Center **reads** proposed budget categories (including Founder planning totals such as $224,850) as research input only. Those figures are **not** awarded or received Grant Center dollars. Does **not** invent award amounts or auto-apply.
- PDF/Word table of contents includes page numbers (PDF destinations + Word TOC field / explicit pages).

## Tests

`npm run test:hq-education-pcs-package-export`  
`npm run test:hq-education-workforce-center`

**Not merged. Not production deployed. Not a regulatory filing. PR #93 / AT-30 untouched.**
